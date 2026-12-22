import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  And,
  Brackets,
  In,
  LessThan,
  MoreThanOrEqual,
  Not,
  Repository,
  SelectQueryBuilder,
} from 'typeorm';
import { PaginatedResult } from '../../common/interfaces/paginated-result.interface';
import { OrderStatus } from '../../common/enums/order-status.enum';
import { JornadaService } from '../tenants/jornada.service';
import { FindOrdersQueryDto } from './dto/find-orders-query.dto';
import { OrderResponseDto } from './dto/order-response.dto';
import { StatsResponseDto } from './dto/stats-response.dto';
import { Order } from './entities/order.entity';
import { toOrderResponse } from './utils/order-response.util';

const AR_OFFSET = '-03:00';

// Máximo de la columna int: buscar un número mayor haría fallar la consulta.
const MAX_ORDER_NUMBER = 2_147_483_647;

const ORDER_RELATIONS = {
  items: true,
  customer: true,
  delivery: true,
  adjustments: true,
} as const;

// Lecturas de pedidos: lista y contadores del panel, detalle, seguimiento y
// estadísticas. Lo que modifica un pedido está en OrdersService.
@Injectable()
export class OrdersQueryService {
  constructor(
    @InjectRepository(Order)
    private readonly orderRepo: Repository<Order>,
    private readonly jornadaService: JornadaService,
  ) {}

  async findAll(
    tenantId: string,
    query: FindOrdersQueryDto,
  ): Promise<PaginatedResult<OrderResponseDto>> {
    const { page = 1, limit = 10, status } = query;

    const qb = this.orderRepo
      .createQueryBuilder('order')
      .leftJoinAndSelect('order.customer', 'customer')
      .leftJoinAndSelect('order.items', 'items')
      .leftJoinAndSelect('order.delivery', 'delivery')
      .leftJoinAndSelect('order.adjustments', 'adjustments')
      .where('order.tenantId = :tenantId', { tenantId });

    if (status) {
      qb.andWhere('order.status = :status', { status });
    }
    await this.applyListFilters(qb, tenantId, query);

    // El id desempata: sin él, dos pedidos del mismo instante podrían repetirse
    // en una página y faltar en otra.
    qb.orderBy('order.createdAt', 'DESC')
      .addOrderBy('order.id', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    const [orders, total] = await qb.getManyAndCount();
    return {
      data: orders.map((o) => toOrderResponse(o)),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async countByStatus(
    tenantId: string,
    query: Omit<FindOrdersQueryDto, 'status' | 'page' | 'limit'>,
  ): Promise<Record<OrderStatus, number>> {
    const qb = this.orderRepo
      .createQueryBuilder('order')
      .leftJoin('order.customer', 'customer')
      .select('order.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .where('order.tenantId = :tenantId', { tenantId });

    await this.applyListFilters(qb, tenantId, query);

    qb.groupBy('order.status');

    const rows = await qb.getRawMany<{
      status: OrderStatus;
      count: string;
    }>();

    const counts = Object.fromEntries(
      Object.values(OrderStatus).map((s) => [s, 0]),
    ) as Record<OrderStatus, number>;

    rows.forEach((r) => {
      counts[r.status] = Number(r.count);
    });

    return counts;
  }

  async findOne(id: string, tenantId: string): Promise<OrderResponseDto> {
    const order = await this.orderRepo.findOne({
      where: { id, tenantId },
      relations: ORDER_RELATIONS,
    });
    if (!order) throw new NotFoundException('Pedido no encontrado');
    return toOrderResponse(order);
  }

  async findByTracking(
    trackingUuid: string,
    tenantId: string,
  ): Promise<OrderResponseDto> {
    const order = await this.orderRepo.findOne({
      where: { trackingUuid, tenantId },
      relations: ORDER_RELATIONS,
    });
    if (!order) throw new NotFoundException('Pedido no encontrado');
    return toOrderResponse(order);
  }

  async getStats(tenantId: string): Promise<StatsResponseDto> {
    // La jornada es el día operativo completo: [inicio, fin) usando el cierre
    // real de los turnos (con arrastre de medianoche), no la medianoche fija.
    const { startDate, endDate } =
      await this.jornadaService.getCurrentJornadaWindow(tenantId);
    const inJornada = And(MoreThanOrEqual(startDate), LessThan(endDate));

    const [ordersToday, pendingOrders, jornadaOrders] = await Promise.all([
      this.orderRepo.count({
        where: { tenantId, createdAt: inJornada },
      }),
      this.orderRepo.count({
        where: {
          tenantId,
          status: OrderStatus.PENDIENTE,
          createdAt: inJornada,
        },
      }),
      this.orderRepo.find({
        where: {
          tenantId,
          createdAt: inJornada,
          status: Not(In([OrderStatus.CANCELADO, OrderStatus.NO_RETIRADO])),
        },
      }),
    ]);

    const revenueToday = jornadaOrders.reduce(
      (sum, o) => sum + Number(o.total),
      0,
    );

    return { ordersToday, revenueToday, pendingOrders };
  }

  // Filtros que comparten la lista y los contadores del panel, para que siempre
  // cuenten los mismos pedidos.
  private async applyListFilters(
    qb: SelectQueryBuilder<Order>,
    tenantId: string,
    query: Pick<
      FindOrdersQueryDto,
      'search' | 'dateFrom' | 'dateTo' | 'jornada'
    >,
  ): Promise<void> {
    const { search, dateFrom, dateTo, jornada } = query;

    if (search) {
      this.applySearch(qb, search);
    }
    if (dateFrom) {
      const start = new Date(`${dateFrom}T00:00:00${AR_OFFSET}`);
      qb.andWhere('order.createdAt >= :start', { start });
    }
    if (dateTo) {
      const end = new Date(`${dateTo}T23:59:59.999${AR_OFFSET}`);
      qb.andWhere('order.createdAt <= :end', { end });
    }
    if (jornada) {
      // Por createdAt y no por jornadaDate, para coincidir con las estadísticas.
      const { startDate, endDate } =
        await this.jornadaService.getCurrentJornadaWindow(tenantId);
      qb.andWhere(
        'order.createdAt >= :jornadaStart AND order.createdAt < :jornadaEnd',
        { jornadaStart: startDate, jornadaEnd: endDate },
      );
    }
  }

  // Busca por nombre del cliente y, si el texto es un número (con o sin #),
  // también por número de pedido exacto. Los Brackets encierran el OR para que
  // no se escape del filtro por tenantId.
  private applySearch(qb: SelectQueryBuilder<Order>, search: string): void {
    const digits = /^#?(\d+)$/.exec(search.trim())?.[1];
    const orderNumber = digits ? Number(digits) : null;

    qb.andWhere(
      new Brackets((where) => {
        where.where('customer.name ILIKE :search', { search: `%${search}%` });
        if (orderNumber !== null && orderNumber <= MAX_ORDER_NUMBER) {
          where.orWhere('order.orderNumber = :orderNumber', { orderNumber });
        }
      }),
    );
  }
}
