import { Check, Entity, PrimaryGeneratedColumn, Column } from 'typeorm';

@Check('CHK_deliveries_fee', '"delivery_fee" >= 0')
@Entity('deliveries')
export class Delivery {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  address: string;

  @Column({ type: 'varchar', nullable: true })
  notes: string | null;

  @Column({
    name: 'delivery_fee',
    type: 'decimal',
    precision: 10,
    scale: 2,
    nullable: true,
  })
  deliveryFee: number | null;
}
