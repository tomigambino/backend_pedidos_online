import { DeliveryType } from '../../../common/enums/delivery-type.enum';
import { OrderStatus } from '../../../common/enums/order-status.enum';
import { PaymentMethod } from '../../../common/enums/payment-method.enum';
import { Tenant } from '../../tenants/entities/tenant.entity';
import { Order } from '../entities/order.entity';

const STATUS_LABELS: Record<OrderStatus, string> = {
  [OrderStatus.PENDIENTE]: 'pendiente',
  [OrderStatus.EN_PREPARACION]: 'en preparación',
  [OrderStatus.LISTO]: 'listo para retirar',
  [OrderStatus.ENTREGADO]: 'entregado',
  [OrderStatus.CANCELADO]: 'cancelado',
  [OrderStatus.NO_RETIRADO]: 'no retirado',
};

export function buildWhatsappMessage(
  order: Order,
  tenant: Tenant | null,
  appUrl: string,
): string {
  const hasBankData = !!(
    tenant?.cbu &&
    tenant?.alias &&
    tenant?.accountHolder &&
    tenant?.bank
  );
  const trackingUrl = `${appUrl}/${tenant?.slug ?? ''}/pedido/${order.trackingUuid}`;
  const statusText = STATUS_LABELS[order.status] ?? order.status;
  const tenantName = tenant?.name ?? 'el local';
  const scheduledLine = order.desiredDeliveryTime
    ? `\nHorario de ${order.deliveryType === DeliveryType.RETIRO_LOCAL ? 'retiro' : 'entrega'} programado: ${formatDesiredDeliveryTime(order.desiredDeliveryTime)}`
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

function formatDesiredDeliveryTime(date: Date): string {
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
