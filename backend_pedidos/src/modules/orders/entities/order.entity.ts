import {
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
import { OrderStatus } from '../../../common/enums/order-status.enum';
import { PaymentMethod } from '../../../common/enums/payment-method.enum';
import { DeliveryType } from '../../../common/enums/delivery-type.enum';

// Garantiza en la base que un local no repita número dentro de una jornada.
@Index(
  'UQ_orders_tenant_jornada_number',
  ['tenantId', 'jornadaDate', 'orderNumber'],
  { unique: true },
)
@Entity('orders')
export class Order {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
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
  // Solo es null en pedidos anteriores a la numeración: create() siempre lo completa.
  @Column({ name: 'order_number', type: 'int', nullable: true })
  orderNumber: number | null;

  // Jornada (YYYY-MM-DD) en la que se creó el pedido. Uso interno: no se expone.
  @Column({ name: 'jornada_date', type: 'date', nullable: true })
  jornadaDate: string | null;

  @Column({ name: 'cancellation_reason', type: 'varchar', nullable: true })
  cancellationReason: string | null;

  @Column({ type: 'decimal', precision: 10, scale: 2 })
  total: number;

  @Column({ type: 'enum', enum: PaymentMethod })
  paymentMethod: PaymentMethod;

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

  @OneToMany(() => OrderItem, (item) => item.order, { cascade: true })
  items: OrderItem[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
