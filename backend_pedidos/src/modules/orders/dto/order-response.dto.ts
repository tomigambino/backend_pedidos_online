import { OrderStatus } from '../../../common/enums/order-status.enum';
import { OrderOrigin } from '../../../common/enums/order-origin.enum';
import { PaymentMethod } from '../../../common/enums/payment-method.enum';
import { DeliveryType } from '../../../common/enums/delivery-type.enum';
import { CustomerResponseDto } from './customer-response.dto';
import { DeliveryResponseDto } from './delivery-response.dto';
import { OrderItemResponseDto } from './order-item-response.dto';

// Importe positivo: recargo. Negativo: descuento.
export class OrderAdjustmentResponseDto {
  reason: string;
  amount: number;
}

export class OrderResponseDto {
  id: string;
  tenantId: string;
  status: OrderStatus;
  trackingUuid: string;
  orderNumber: number;
  origin: OrderOrigin;
  cancellationReason: string | null;
  subtotal: number;
  adjustments: OrderAdjustmentResponseDto[];
  total: number;
  paymentMethod: PaymentMethod;
  paidAt: Date | null;
  cashAmount: number | null;
  deliveryType: DeliveryType;
  notes: string | null;
  desiredDeliveryTime: Date | null;
  estimatedReadyAt: Date | null;
  customer: CustomerResponseDto;
  delivery: DeliveryResponseDto | null;
  items: OrderItemResponseDto[];
  createdAt: Date;
  updatedAt: Date;
}
