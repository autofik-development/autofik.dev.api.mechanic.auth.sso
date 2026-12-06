import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Unique,
  Check,
} from 'typeorm';
import { Mechanic } from './mechanic';

// One row per customer rating for a mechanic; feeds the MechanicRate aggregate.
@Entity('mechanic_rating_logs')
@Unique('UQ_mechanic_rating_logs_user_mechanic', ['userId', 'mechanicId'])
@Check('CHK_mechanic_rating_logs_score', 'score BETWEEN 1 AND 5')
export class MechanicRatingLog {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'mechanic_id' })
  mechanicId!: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @Column({ type: 'varchar', name: 'sos_id', length: 100, nullable: true })
  sosId?: string;

  @Column({ type: 'smallint', name: 'score' })
  score!: number;

  @Column({ type: 'text', name: 'comment', nullable: true })
  comment?: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @ManyToOne(() => Mechanic, (mechanic) => mechanic.ratingLogs, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mechanic_id' })
  mechanic?: Mechanic;
}
