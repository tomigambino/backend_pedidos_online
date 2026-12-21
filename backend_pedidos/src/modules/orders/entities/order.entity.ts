import {
  Check,
  Entity,
  PrimaryGeneratedColumn,
  Column,
  Index,
  ManyToOne,
  JoinColumn,
  OneToOne,
  OneToMany,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Tenant } from '../../tenants/entities/tenant.entity';
import { Customer } from './customer.entity';
import { Delivery } from './delivery.entity';
import { OrderItem } from './order-item.entity';
import { OrderAdjustment } from './order-adjustment.entity';
import { OrderStatus } from '../../../common/enums/order-status.enum';
import { OrderOrigin } from '../../../common/enums/order-origin.enum';
import { PaymentMethod } from '../../../common/enums/payment-method.enum';
import { DeliveryType } from '../../../common/enums/delivery-type.enum';

// Garantiza en la base que un local no repita número dentro de una jornada.
@Index(
  'UQ_orders_tenant_jornada_number',
  ['tenantId', 'jornadaDate', 'orderNumber'],
  { unique: true },
)
// Así consulta el panel: los pedidos del local en un rango de fechas.
@Index('IDX_orders_tenant_created_at', ['tenantId', 'createdAt'])
@Check('CHK_orders_subtotal', '"subtotal" >= 0')
@Check('CHK_orders_cash_amount', '"cash_amount" >= 0')
@Check('CHK_orders_total', '"total" >= 0')
@Entity('orders')
export class Order {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'tenant_id' })
  tenantId: string;

  @ManyToOne(() => Tenant)
  @JoinColumn({ name: 'tenant_id' })
  tenant: Tenant;

  @Column({ type: 'enum', enum: OrderStatus, default: OrderStatus.PENDIENTE })
  status: OrderStatus;

  @Column({ name: 'tracking_uuid', unique: true })
  trackingUuid: string;

  // Número visible del pedido (#100, #101, ...). Correlativo por local y jornada.
  @Column({ name: 'order_number', type: 'int' })
  orderNumber: number;

  // Jornada (YYYY-MM-DD) en la que se creó el pedido. Uso interno: no se expone.
  @Column({ name: 'jornada_date', type: 'date' })
  jornadaDate: string;

  // WEB: lo hizo el cliente desde el menú. PANEL: lo cargó el local.
  @Column({ type: 'enum', enum: OrderOrigin, default: OrderOrigin.WEB })
  origin: OrderOrigin;

  @Column({ name: 'cancellation_reason', type: 'varchar', nullable: true })
  cancellationReason: string | null;

  // Suma de los productos, sin envío, recargos ni descuentos.
  @Column({ type: 'decimal', precision: 10, scale: 2 })
  subtotal: number;

  @Column({ type: 'decimal', precision: 10, scale: 2 })
  total: number;

  @Column({ name: 'payment_method', type: 'enum', enum: PaymentMethod })
  paymentMethod: PaymentMethod;

  // Cuándo marcó el local que recibió el pago. Es null si todavía no lo hizo.
  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true })
  paidAt: Date | null;

  // Con cuánto paga el cliente en efectivo, para llevarle el vuelto.
  @Column({
    name: 'cash_amount',
    type: 'decimal',
    precision: 10,
    scale: 2,
    nullable: true,
  })
  cashAmount: number | null;

  @Column({ type: 'enum', enum: DeliveryType, name: 'delivery_type' })
  deliveryType: DeliveryType;

  @OneToOne(() => Customer, { cascade: true })
  @JoinColumn({ name: 'customer_id' })
  customer: Customer;

  @Column({ name: 'customer_id' })
  customerId: string;

  @OneToOne(() => Delivery, { nullable: true, cascade: true })
  @JoinColumn({ name: 'delivery_id' })
  delivery: Delivery | null;

  @Column({ name: 'delivery_id', nullable: true })
  deliveryId: string | null;

  @Column({ type: 'varchar', nullable: true })
  notes: string | null;

  @Column({
    name: 'desired_delivery_time',
    type: 'timestamptz',
    nullable: true,
  })
  desiredDeliveryTime: Date | null;

  // Hora prometida al cliente. Se fija al confirmar el pedido, a partir de la
  // demora del local. Es null hasta entonces y en los pedidos programados.
  @Column({ name: 'estimated_ready_at', type: 'timestamptz', nullable: true })
  estimatedReadyAt: Date | null;

  @OneToMany(() => OrderItem, (item) => item.order, { cascade: true })
  items: OrderItem[];

  @OneToMany(() => OrderAdjustment, (adjustment) => adjustment.order, {
    cascade: true,
  })
  adjustments: OrderAdjustment[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
