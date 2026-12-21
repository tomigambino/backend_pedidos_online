import { Order } from '../entities/order.entity';
import { OrderResponseDto } from '../dto/order-response.dto';

// Pide el pedido con sus relaciones: customer, items, delivery y adjustments.
export function toOrderResponse(order: Order): OrderResponseDto {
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
