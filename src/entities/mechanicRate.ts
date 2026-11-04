import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Mechanic } from './mechanic';

@Entity('mechanic_rates')
export class MechanicRate {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'mechanic_id', unique: true })
  mechanicId!: string;

  @Column({ type: 'float', name: 'rating_avg', nullable: true })
  ratingAvg?: number;

  @Column({ type: 'int', name: 'rating_count', default: 0 })
  ratingCount!: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @ManyToOne(() => Mechanic, (mechanic) => mechanic.rates, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mechanic_id' })
  mechanic?: Mechanic;
}
