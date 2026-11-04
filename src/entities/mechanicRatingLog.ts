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
import { User } from './user';

// One row per completed SOS job rated by a user. sos_id is an external
// reference — SOS/booking lifecycle is owned by another service, this table
// only records that (user, sos) has been rated and feeds the MechanicRate
// aggregate (rating_avg/rating_count).
@Entity('mechanic_rating_logs')
@Unique(['userId', 'sosId'])
@Check('CHK_mechanic_rating_logs_score', 'score BETWEEN 1 AND 5')
export class MechanicRatingLog {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'mechanic_id' })
  mechanicId!: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @Column({ type: 'varchar', name: 'sos_id', length: 100 })
  sosId!: string;

  @Column({ type: 'smallint', name: 'score' })
  score!: number;

  @Column({ type: 'text', name: 'comment', nullable: true })
  comment?: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @ManyToOne(() => Mechanic, (mechanic) => mechanic.ratingLogs, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mechanic_id' })
  mechanic?: Mechanic;

  @ManyToOne(() => User, (user) => user.ratingLogs, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;
}
