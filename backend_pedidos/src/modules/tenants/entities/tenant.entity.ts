import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Check('CHK_tenants_delivery_cost', '"delivery_cost" >= 0')
@Check(
  'CHK_tenants_delays',
  '"pickup_delay_minutes" >= 0 AND "delivery_delay_minutes" >= 0',
)
@Entity('tenants')
export class Tenant {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true })
  slug: string;

  @Column()
  name: string;

  @Column({ type: 'varchar', nullable: true })
  logo: string | null;

  @Column({ type: 'varchar', nullable: true })
  banner: string | null;

  @Column({ name: 'primary_color', nullable: true })
  primaryColor: string;

  @Column({ name: 'secondary_color', nullable: true })
  secondaryColor: string;

  @Column({ nullable: true })
  whatsapp: string;

  @Column({ nullable: true })
  address: string;

  @Column({ name: 'delivery_cost_enabled', default: false })
  deliveryCostEnabled: boolean;

  @Column({
    name: 'delivery_cost',
    type: 'decimal',
    precision: 10,
    scale: 2,
    nullable: true,
  })
  deliveryCost: number;

  // Demoras habituales en minutos. En 0 no se le muestra ninguna al cliente.
  @Column({ name: 'pickup_delay_minutes', type: 'int', default: 0 })
  pickupDelayMinutes: number;

  @Column({ name: 'delivery_delay_minutes', type: 'int', default: 0 })
  deliveryDelayMinutes: number;

  @Column({ nullable: true })
  description: string;

  @Column({ name: 'is_open', default: true })
  isOpen: boolean;

  @Column({ nullable: true })
  cbu: string;

  @Column({ nullable: true })
  alias: string;

  @Column({ name: 'account_holder', nullable: true })
  accountHolder: string;

  @Column({ nullable: true })
  bank: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
