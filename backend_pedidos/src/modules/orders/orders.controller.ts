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
import { Observable } from 'rxjs';
import { Throttle } from '@nestjs/throttler';
import { OrdersService } from './orders.service';
import { OrdersQueryService } from './orders-query.service';
import { OrdersSseService } from './orders-sse.service';
import { FindOrdersQueryDto } from './dto/find-orders-query.dto';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { UserId } from '../../common/decorators/user-id.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth/jwt-auth.guard';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { UpdateOrderPaymentDto } from './dto/update-order-payment.dto';
import { UpdateCustomerPhoneDto } from './dto/update-customer-phone.dto';
import { UpdateEstimatedTimeDto } from './dto/update-estimated-time.dto';
import { buildTrackingStream } from './utils/tracking-stream.util';

@Controller(':tenant/orders')
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly ordersQuery: OrdersQueryService,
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
    return this.ordersQuery.findAll(
      tenantId,
      query ?? new FindOrdersQueryDto(),
    );
  }

  @Get('admin/counts')
  @UseGuards(JwtAuthGuard)
  getCounts(@TenantId() tenantId: string, @Query() query: FindOrdersQueryDto) {
    return this.ordersQuery.countByStatus(tenantId, query);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @TenantId() tenantId: string,
  ) {
    return this.ordersQuery.findOne(id, tenantId);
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

  @Patch(':id/estimated-time')
  @UseGuards(JwtAuthGuard)
  updateEstimatedTime(
    @Param('id', ParseUUIDPipe) id: string,
    @TenantId() tenantId: string,
    @Body() dto: UpdateEstimatedTimeDto,
  ) {
    return this.ordersService.updateEstimatedTime(id, tenantId, dto.addMinutes);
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

  // Sin límite propio: la página la pide el servidor de Next, así que todos los
  // clientes llegan con la misma IP. El uuid no se puede adivinar.
  @Get(':uuid/track')
  track(
    @Param('uuid', ParseUUIDPipe) uuid: string,
    @TenantId() tenantId: string,
  ) {
    return this.ordersQuery.findByTracking(uuid, tenantId);
  }

  @Get('admin/stats')
  @UseGuards(JwtAuthGuard)
  stats(@TenantId() tenantId: string) {
    return this.ordersQuery.getStats(tenantId);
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
    return buildTrackingStream(async () => {
      const { status, estimatedReadyAt } =
        await this.ordersQuery.findByTracking(uuid, tenantId);
      return { status, estimatedReadyAt };
    }, this.sseService.changes(uuid));
  }
}
