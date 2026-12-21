import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Order } from './order.entity';

// Recargo (importe positivo) o descuento (importe negativo) aplicado al pedido.
@Check('CHK_order_adjustments_amount', '"amount" <> 0')
@Entity('order_adjustments')
export class OrderAdjustment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ name: 'order_id' })
  orderId: string;

  @ManyToOne(() => Order, (order) => order.adjustments, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order: Order;

  @Column()
  reason: string;

  @Column({ type: 'decimal', precision: 10, scale: 2 })
  amount: number;
}
