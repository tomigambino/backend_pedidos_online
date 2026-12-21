import {
  Body,
  Controller,
  Get,
  MessageEvent,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { Observable, concat, defer } from 'rxjs';
import { map, takeWhile, finalize } from 'rxjs/operators';
import { Throttle } from '@nestjs/throttler';
import { OrdersService } from './orders.service';
import { OrdersSseService } from './orders-sse.service';
import { FindOrdersQueryDto } from './dto/find-orders-query.dto';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { UserId } from '../../common/decorators/user-id.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth/jwt-auth.guard';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { UpdateOrderPaymentDto } from './dto/update-order-payment.dto';
import { UpdateCustomerPhoneDto } from './dto/update-customer-phone.dto';
import { TERMINAL_STATES } from './constants/order-transitions';
import { OrderStatus } from '../../common/enums/order-status.enum';

@Controller(':tenant/orders')
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly sseService: OrdersSseService,
  ) {}

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post()
  create(@Body() dto: CreateOrderDto, @TenantId() tenantId: string) {
    return this.ordersService.create(dto, tenantId);
  }

  // Pedido que carga el local desde su panel (mostrador, teléfono).
  @Post('admin')
  @UseGuards(JwtAuthGuard)
  createFromPanel(
    @Body() dto: CreateOrderDto,
    @TenantId() tenantId: string,
    @UserId() userId: string,
  ) {
    return this.ordersService.create(dto, tenantId, userId);
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  findAll(@TenantId() tenantId: string, @Query() query?: FindOrdersQueryDto) {
    return this.ordersService.findAll(
      tenantId,
      query ?? new FindOrdersQueryDto(),
    );
  }

  @Get('admin/counts')
  @UseGuards(JwtAuthGuard)
  getCounts(@TenantId() tenantId: string, @Query() query: FindOrdersQueryDto) {
    return this.ordersService.countByStatus(tenantId, query);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @TenantId() tenantId: string,
  ) {
    return this.ordersService.findOne(id, tenantId);
  }

  @Patch(':id/status')
  @UseGuards(JwtAuthGuard)
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @TenantId() tenantId: string,
    @UserId() userId: string,
    @Body() dto: UpdateOrderStatusDto,
  ) {
    return this.ordersService.updateStatus(id, tenantId, userId, dto);
  }

  @Patch(':id/payment')
  @UseGuards(JwtAuthGuard)
  updatePayment(
    @Param('id', ParseUUIDPipe) id: string,
    @TenantId() tenantId: string,
    @Body() dto: UpdateOrderPaymentDto,
  ) {
    return this.ordersService.updatePayment(id, tenantId, dto.paid);
  }

  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Get(':uuid/track')
  track(
    @Param('uuid', ParseUUIDPipe) uuid: string,
    @TenantId() tenantId: string,
  ) {
    return this.ordersService.findByTracking(uuid, tenantId);
  }

  @Get('admin/stats')
  @UseGuards(JwtAuthGuard)
  stats(@TenantId() tenantId: string) {
    return this.ordersService.getStats(tenantId);
  }

  @Get(':id/whatsapp-link')
  @UseGuards(JwtAuthGuard)
  whatsappLink(
    @Param('id', ParseUUIDPipe) id: string,
    @TenantId() tenantId: string,
  ) {
    return this.ordersService.getWhatsAppLink(id, tenantId);
  }

  @Throttle({ default: { limit: 3, ttl: 60000 } })
  @Patch(':uuid/customer/phone')
  updatePhone(
    @Param('uuid', ParseUUIDPipe) uuid: string,
    @TenantId() tenantId: string,
    @Body() dto: UpdateCustomerPhoneDto,
  ) {
    return this.ordersService.updateCustomerPhone(uuid, tenantId, dto.phone);
  }

  // Público — sin JwtAuthGuard
  @Sse(':uuid/status-stream')
  statusStream(
    @Param('uuid', ParseUUIDPipe) uuid: string,
    @TenantId() tenantId: string,
  ): Observable<MessageEvent> {
    this.sseService.connect(uuid);

    // defer para que la consulta ocurra en el momento de suscripción
    const initial$ = defer(async () => {
      const order = await this.ordersService.findByTracking(uuid, tenantId);
      return order.status;
    });

    const updates$ = this.sseService.getOrCreate(uuid).asObservable();

    return concat(initial$, updates$).pipe(
      map((status) => ({ data: status })),
      // Completa automáticamente al llegar a estado terminal
      takeWhile(
        (event) => !TERMINAL_STATES.includes(event.data as OrderStatus),
        true,
      ),
      finalize(() => this.sseService.disconnect(uuid)),
    );
  }
}
