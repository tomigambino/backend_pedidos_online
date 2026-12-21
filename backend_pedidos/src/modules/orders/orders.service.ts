import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import {
  Brackets,
  DataSource,
  EntityManager,
  Repository,
  SelectQueryBuilder,
  And,
  MoreThanOrEqual,
  LessThan,
  Not,
} from 'typeorm';
import { v4 as uuid } from 'uuid';
import { Order } from './entities/order.entity';
import { Delivery } from './entities/delivery.entity';
import { Tenant } from '../tenants/entities/tenant.entity';
import { JornadaService } from '../tenants/jornada.service';
import { ProductsService } from '../products/products.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { OrderResponseDto } from './dto/order-response.dto';
import { StatsResponseDto } from './dto/stats-response.dto';
import { PaginatedResult } from '../../common/interfaces/paginated-result.interface';
import { VALID_TRANSITIONS } from './constants/order-transitions';
import { OrderStatus } from '../../common/enums/order-status.enum';
import { DeliveryType } from '../../common/enums/delivery-type.enum';
import { OrderOrigin } from '../../common/enums/order-origin.enum';
import { PaymentMethod } from '../../common/enums/payment-method.enum';
import { OrderItem } from './entities/order-item.entity';
import { OrderStatusHistory } from './entities/order-status-history.entity';
import { Customer } from './entities/customer.entity';
import { OrdersSseService } from './orders-sse.service';
import { computeOrderTotals } from './utils/order-totals.util';
import { toWhatsappNumber } from './utils/phone.util';
import { FindOrdersQueryDto } from './dto/find-orders-query.dto';

const AR_OFFSET = '-03:00';

// Primer número de pedido de cada jornada. No arranca en 1 para no revelar
// cuántos pedidos lleva el local.
const FIRST_ORDER_NUMBER = 100;

// Máximo de la columna int: buscar un número mayor haría fallar la consulta.
const MAX_ORDER_NUMBER = 2_147_483_647;

const DEFAULT_APP_URL = 'http://localhost:3000';

const STATUS_LABELS: Record<OrderStatus, string> = {
  [OrderStatus.PENDIENTE]: 'pendiente',
  [OrderStatus.EN_PREPARACION]: 'en preparación',
  [OrderStatus.LISTO]: 'listo para retirar',
  [OrderStatus.ENTREGADO]: 'entregado',
  [OrderStatus.CANCELADO]: 'cancelado',
  [OrderStatus.NO_RETIRADO]: 'no retirado',
};

// Demora habitual del local, en minutos, según cómo se entrega el pedido.
function delayMinutesFor(tenant: Tenant, deliveryType: DeliveryType): number {
  return deliveryType === DeliveryType.ENVIO_DOMICILIO
    ? tenant.deliveryDelayMinutes
    : tenant.pickupDelayMinutes;
}

function minutesFromNow(minutes: number): Date {
  return new Date(Date.now() + minutes * 60_000);
}

@Injectable()
export class OrdersService {
  constructor(
    @InjectRepository(Order)
    private readonly orderRepo: Repository<Order>,
    @InjectRepository(Tenant)
    private readonly tenantRepo: Repository<Tenant>,
    @InjectRepository(Customer)
    private readonly customerRepo: Repository<Customer>,
    private readonly productsService: ProductsService,
    private readonly sseService: OrdersSseService,
    private readonly dataSource: DataSource,
    private readonly jornadaService: JornadaService,
    private readonly configService: ConfigService,
  ) {}

  // panelUserId llega solo cuando el pedido lo carga el local desde su panel.
  async create(
    dto: CreateOrderDto,
    tenantId: string,
    panelUserId: string | null = null,
  ): Promise<OrderResponseDto> {
    const tenant = await this.tenantRepo.findOne({ where: { id: tenantId } });
    if (!tenant) throw new NotFoundException('Tenant no encontrado');

    if (!tenant.isOpen) {
      throw new BadRequestException(
        'El local está cerrado y no recibe pedidos',
      );
    }

    if (
      dto.deliveryType === DeliveryType.ENVIO_DOMICILIO &&
      dto.paymentMethod === PaymentMethod.TARJETA_DEBITO
    ) {
      throw new BadRequestException(
        'No se puede pagar con tarjeta de débito en envío a domicilio. Elegí efectivo o transferencia.',
      );
    }

    if (
      dto.cashAmount !== undefined &&
      dto.paymentMethod !== PaymentMethod.EFECTIVO
    ) {
      throw new BadRequestException(
        'El monto con el que paga solo corresponde a los pedidos en efectivo',
      );
    }

    await this.assertOrderTime(dto, tenant, panelUserId !== null);

    // Lo que usa otras conexiones del pool se resuelve antes de abrir la
    // transacción: adentro se espera el bloqueo del local, y pedir una segunda
    // conexión mientras tanto podría agotar el pool con pedidos simultáneos.
    // Snapshot de productos
    const items = await Promise.all(
      dto.items.map(async (itemDto) => {
        // Delega a ProductsService — centraliza lógica y resuelve el isActive
        const product = await this.productsService.findOneForOrder(
          itemDto.productId,
          tenantId,
        );
        const item = new OrderItem();
        item.productId = product.id;
        item.name = product.name;
        item.price = product.price;
        item.quantity = itemDto.quantity;
        return item;
      }),
    );

    // La jornada y createdAt salen del mismo instante, así el número y las
    // estadísticas ubican al pedido en la misma jornada.
    const createdAt = new Date();
    const { operationalDate: jornadaDate } =
      await this.jornadaService.getCurrentJornadaWindow(tenantId, createdAt);

    return this.dataSource.transaction(async (manager) => {
      const customer = new Customer();
      customer.name = dto.customer.name;
      customer.phone = dto.customer.phone;
      customer.address = dto.customer.address ?? null;

      let delivery: Delivery | null = null;
      if (dto.deliveryType === DeliveryType.ENVIO_DOMICILIO) {
        delivery = new Delivery();
        delivery.address = dto.address!;
        delivery.notes = dto.deliveryNotes ?? null;
        delivery.deliveryFee = tenant.deliveryCostEnabled
          ? Number(tenant.deliveryCost)
          : null;
      }

      const { subtotal, total } = computeOrderTotals({
        items,
        deliveryFee: delivery?.deliveryFee ?? null,
        adjustments: [],
      });
      if (dto.cashAmount !== undefined && dto.cashAmount < total) {
        throw new BadRequestException(
          'El monto con el que paga no alcanza para cubrir el total',
        );
      }

      const order = new Order();
      order.tenantId = tenantId;
      order.status = OrderStatus.PENDIENTE;
      order.trackingUuid = uuid();
      order.jornadaDate = jornadaDate;
      order.orderNumber = await this.nextOrderNumber(
        manager,
        tenantId,
        jornadaDate,
      );
      order.origin = panelUserId ? OrderOrigin.PANEL : OrderOrigin.WEB;
      order.createdAt = createdAt;
      order.cancellationReason = null;
      order.subtotal = subtotal;
      order.adjustments = [];
      order.total = total;
      order.paymentMethod = dto.paymentMethod;
      order.cashAmount = dto.cashAmount ?? null;
      order.deliveryType = dto.deliveryType;
      order.customer = customer;
      order.delivery = delivery;
      order.items = items;
      order.notes = dto.notes ?? null;
      order.desiredDeliveryTime = dto.desiredDeliveryTime
        ? new Date(dto.desiredDeliveryTime)
        : null;

      const saved = await manager.getRepository(Order).save(order);
      await this.recordStatus(manager, saved, panelUserId, createdAt);
      return this.toResponse(saved);
    });
  }

  /**
   * Controla el horario del pedido contra el turno en el que se puede pedir.
   * - Programado: desde ahora más la demora, y hasta el cierre.
   * - "Lo antes posible": solo durante el turno. No se le exige al local cuando
   *   carga el pedido desde su panel, porque está ahí para prepararlo.
   */
  private async assertOrderTime(
    dto: CreateOrderDto,
    tenant: Tenant,
    fromPanel: boolean,
  ): Promise<void> {
    if (!dto.desiredDeliveryTime && fromPanel) return;

    const now = new Date();
    const delay = delayMinutesFor(tenant, dto.deliveryType);
    const shift = await this.jornadaService.resolveTargetShift(
      tenant.id,
      now,
      delay,
    );

    if (!dto.desiredDeliveryTime) {
      if (!shift || now < shift.startDate) {
        throw new BadRequestException(
          'El local está fuera de su horario de atención',
        );
      }
      return;
    }

    const desired = new Date(dto.desiredDeliveryTime);
    if (Number.isNaN(desired.getTime())) {
      throw new BadRequestException('desiredDeliveryTime inválido');
    }
    // Se cuenta desde el minuto en curso: a las 22:45:30, con 45 minutos de
    // demora, todavía se puede elegir 23:30.
    const currentMinute = Math.floor(now.getTime() / 60_000) * 60_000;
    if (desired.getTime() < currentMinute + delay * 60_000) {
      throw new BadRequestException(
        `El horario deseado debe ser al menos ${delay} minutos después de ahora`,
      );
    }
    if (!shift) {
      throw new BadRequestException('El local está cerrado ese día');
    }
    if (desired < shift.startDate || desired > shift.closingDate) {
      throw new BadRequestException(
        `El horario deseado debe estar entre ${shift.openingTime} y ${shift.closingTime}`,
      );
    }
  }

  /**
   * Siguiente número de pedido del local en la jornada. Bloquea la fila del tenant
   * hasta el final de la transacción, así dos pedidos simultáneos no lo repiten.
   *
   * El reinicio por jornada se decide solo acá: para una numeración continua por
   * local alcanza con quitar la condición de jornadaDate.
   */
  private async nextOrderNumber(
    manager: EntityManager,
    tenantId: string,
    jornadaDate: string,
  ): Promise<number> {
    await manager.findOneOrFail(Tenant, {
      select: { id: true },
      where: { id: tenantId },
      lock: { mode: 'pessimistic_write' },
    });
    const row = await manager
      .createQueryBuilder(Order, 'o')
      .select('MAX(o.orderNumber)', 'last')
      .where('o.tenantId = :tenantId', { tenantId })
      .andWhere('o.jornadaDate = :jornadaDate', { jornadaDate })
      .getRawOne<{ last: number | null }>();
    return row?.last ? row.last + 1 : FIRST_ORDER_NUMBER;
  }

  private async recordStatus(
    manager: EntityManager,
    order: Order,
    userId: string | null,
    createdAt: Date,
  ): Promise<void> {
    await manager.insert(OrderStatusHistory, {
      orderId: order.id,
      status: order.status,
      userId,
      createdAt,
    });
  }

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
      data: orders.map((o) => this.toResponse(o)),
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

    const rows = await qb.getRawMany();

    const counts = Object.fromEntries(
      Object.values(OrderStatus).map((s) => [s, 0]),
    ) as Record<OrderStatus, number>;

    rows.forEach((r) => {
      counts[r.status as OrderStatus] = Number(r.count);
    });

    return counts;
  }

  async findOne(id: string, tenantId: string): Promise<OrderResponseDto> {
    const order = await this.findOneOrFail(id, tenantId, {
      items: true,
      customer: true,
      delivery: true,
      adjustments: true,
    });
    return this.toResponse(order);
  }

  async findByTracking(
    trackingUuid: string,
    tenantId: string,
  ): Promise<OrderResponseDto> {
    const order = await this.orderRepo.findOne({
      where: { trackingUuid, tenantId },
      relations: {
        items: true,
        customer: true,
        delivery: true,
        adjustments: true,
      },
    });
    if (!order) throw new NotFoundException('Pedido no encontrado');
    return this.toResponse(order);
  }

  async updateStatus(
    id: string,
    tenantId: string,
    userId: string,
    {
      status: newStatus,
      cancellationReason,
      estimatedMinutes,
    }: UpdateOrderStatusDto,
  ): Promise<OrderResponseDto> {
    const order = await this.dataSource.transaction(async (manager) => {
      const locked = await this.lockOrder(manager, id, tenantId);

      const allowed = VALID_TRANSITIONS[locked.status];
      if (!allowed.includes(newStatus)) {
        throw new BadRequestException(
          `Transición inválida: ${locked.status} → ${newStatus}`,
        );
      }

      locked.status = newStatus;
      locked.cancellationReason =
        newStatus === OrderStatus.CANCELADO
          ? (cancellationReason ?? null)
          : null;

      if (
        newStatus === OrderStatus.EN_PREPARACION &&
        !locked.desiredDeliveryTime
      ) {
        const tenant = await manager.findOneByOrFail(Tenant, { id: tenantId });
        const minutes =
          estimatedMinutes ?? delayMinutesFor(tenant, locked.deliveryType);
        locked.estimatedReadyAt = minutes ? minutesFromNow(minutes) : null;
      }

      const saved = await manager.save(locked);
      await this.recordStatus(manager, saved, userId, new Date());
      return saved;
    });

    this.sseService.notify(order.trackingUuid);

    return this.toResponse(order);
  }

  async updateEstimatedTime(
    id: string,
    tenantId: string,
    addMinutes: number,
  ): Promise<OrderResponseDto> {
    const order = await this.dataSource.transaction(async (manager) => {
      const locked = await this.lockOrder(manager, id, tenantId);
      if (
        locked.status !== OrderStatus.EN_PREPARACION ||
        locked.desiredDeliveryTime
      ) {
        throw new BadRequestException(
          'Solo se puede cambiar la hora estimada de un pedido en preparación que no sea programado',
        );
      }
      // Si la hora ya pasó, los minutos se suman desde ahora.
      const now = Date.now();
      const current = locked.estimatedReadyAt?.getTime() ?? now;
      const base = addMinutes > 0 ? Math.max(current, now) : current;
      locked.estimatedReadyAt = new Date(
        Math.max(base + addMinutes * 60_000, now),
      );
      return manager.save(locked);
    });

    this.sseService.notify(order.trackingUuid);
    return this.toResponse(order);
  }

  // Al desmarcar el pago, por ejemplo si se tocó por error, vuelve a null.
  async updatePayment(
    id: string,
    tenantId: string,
    paid: boolean,
  ): Promise<OrderResponseDto> {
    const order = await this.dataSource.transaction(async (manager) => {
      const locked = await this.lockOrder(manager, id, tenantId);
      locked.paidAt = paid ? (locked.paidAt ?? new Date()) : null;
      return manager.save(locked);
    });
    return this.toResponse(order);
  }

  // Trae el pedido completo y lo bloquea hasta el final de la transacción.
  private async lockOrder(
    manager: EntityManager,
    id: string,
    tenantId: string,
  ): Promise<Order> {
    const order = await manager
      .createQueryBuilder(Order, 'o')
      .setLock('pessimistic_write', undefined, ['o'])
      .leftJoinAndSelect('o.customer', 'customer')
      .leftJoinAndSelect('o.items', 'items')
      .leftJoinAndSelect('o.delivery', 'delivery')
      .leftJoinAndSelect('o.adjustments', 'adjustments')
      .where('o.id = :id AND o.tenantId = :tenantId', { id, tenantId })
      .getOne();
    if (!order) throw new NotFoundException('Pedido no encontrado');
    return order;
  }

  async getWhatsAppLink(
    id: string,
    tenantId: string,
  ): Promise<{ url: string; message: string }> {
    const order = await this.findOneOrFail(id, tenantId, {
      customer: true,
    });

    const tenant = await this.tenantRepo.findOne({ where: { id: tenantId } });
    const customerPhone = order.customer?.phone;
    if (!customerPhone) {
      throw new BadRequestException('El cliente no tiene teléfono registrado');
    }

    const phone = toWhatsappNumber(customerPhone);
    if (!phone) {
      throw new BadRequestException(
        `El teléfono ${customerPhone} está incompleto: falta el código de área`,
      );
    }

    const message = this.buildWhatsappMessage(order, tenant);
    const encoded = encodeURIComponent(message);
    return { url: `https://wa.me/${phone}?text=${encoded}`, message };
  }

  private buildWhatsappMessage(order: Order, tenant: Tenant | null): string {
    const hasBankData = !!(
      tenant?.cbu &&
      tenant?.alias &&
      tenant?.accountHolder &&
      tenant?.bank
    );
    const trackingUrl = `${this.appUrl()}/${tenant?.slug ?? ''}/pedido/${order.trackingUuid}`;
    const statusText = STATUS_LABELS[order.status] ?? order.status;
    const tenantName = tenant?.name ?? 'el local';
    const scheduledLine = order.desiredDeliveryTime
      ? `\nHorario de ${order.deliveryType === DeliveryType.RETIRO_LOCAL ? 'retiro' : 'entrega'} programado: ${this.formatDesiredDeliveryTime(order.desiredDeliveryTime)}`
      : '';

    if (
      tenant &&
      order.paymentMethod === PaymentMethod.TRANSFERENCIA &&
      !order.paidAt &&
      hasBankData
    ) {
      return (
        `¡Hola ${order.customer.name}! Tu pedido #${order.orderNumber} en ${tenantName} está ${statusText}. Para completar el pago por transferencia:\n\n` +
        `Banco: ${tenant.bank}\nAlias: ${tenant.alias}\nCBU: ${tenant.cbu}\nTitular: ${tenant.accountHolder}\nMonto: $${Number(order.total).toLocaleString('es-AR')}\n\n` +
        `Seguilo en tiempo real acá: ${trackingUrl}${scheduledLine}\nCualquier consulta, quedo a disposición. ¡Gracias por tu compra!`
      );
    }

    return `¡Hola ${order.customer.name}! Tu pedido #${order.orderNumber} en ${tenantName} está ${statusText}. Seguilo en tiempo real acá: ${trackingUrl}.${scheduledLine} Cualquier consulta, quedo a disposición. ¡Gracias por tu compra!`;
  }

  // Se lee al usarla y no en una constante del módulo: este archivo se importa
  // antes de que ConfigModule cargue el .env.
  private appUrl(): string {
    return this.configService
      .get<string>('APP_URL', DEFAULT_APP_URL)
      .replace(/\/+$/, '');
  }

  async updateCustomerPhone(
    trackingUuid: string,
    tenantId: string,
    phone: string,
  ): Promise<{ phone: string }> {
    const order = await this.orderRepo.findOne({
      where: { trackingUuid, tenantId },
    });
    if (!order) throw new NotFoundException('Pedido no encontrado');

    const customer = await this.customerRepo.findOne({
      where: { id: order.customerId },
    });
    if (!customer) throw new NotFoundException('Cliente no encontrado');

    customer.phone = phone;
    await this.customerRepo.save(customer);
    return { phone };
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
          status: Not(OrderStatus.CANCELADO),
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

  private async findOneOrFail(
    id: string,
    tenantId: string,
    relations: Record<string, boolean> = {},
  ): Promise<Order> {
    const order = await this.orderRepo.findOne({
      where: { id, tenantId },
      relations,
    });
    if (!order) throw new NotFoundException('Pedido no encontrado');
    return order;
  }

  private toResponse(order: Order): OrderResponseDto {
    return {
      id: order.id,
      tenantId: order.tenantId,
      status: order.status,
      trackingUuid: order.trackingUuid,
      orderNumber: order.orderNumber,
      origin: order.origin,
      cancellationReason: order.cancellationReason ?? null,
      subtotal: Number(order.subtotal),
      adjustments: (order.adjustments ?? []).map((adjustment) => ({
        reason: adjustment.reason,
        amount: Number(adjustment.amount),
      })),
      total: Number(order.total),
      paymentMethod: order.paymentMethod,
      paidAt: order.paidAt ?? null,
      cashAmount: order.cashAmount != null ? Number(order.cashAmount) : null,
      deliveryType: order.deliveryType,
      notes: order.notes ?? null,
      desiredDeliveryTime: order.desiredDeliveryTime ?? null,
      estimatedReadyAt: order.estimatedReadyAt ?? null,
      customer: {
        id: order.customer?.id,
        name: order.customer?.name,
        phone: order.customer.phone,
        address: order.customer?.address ?? null,
      },
      delivery: order.delivery
        ? {
            id: order.delivery.id,
            address: order.delivery.address,
            notes: order.delivery.notes ?? null,
            deliveryFee:
              order.delivery.deliveryFee !== null
                ? Number(order.delivery.deliveryFee)
                : null,
          }
        : null,
      items: (order.items ?? []).map((item) => ({
        id: item.id,
        productId: item.productId,
        name: item.name,
        price: Number(item.price),
        quantity: item.quantity,
      })),
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
    };
  }

  private formatDesiredDeliveryTime(date: Date): string {
    return new Intl.DateTimeFormat('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  }
}
