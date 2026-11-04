import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
  Unique,
  Check,
} from 'typeorm';
import { GarageProfile } from './userGarageProfile';

@Entity('garage_operating_hours')
@Unique(['garageId', 'dayOfWeek'])
@Index(['garageId'])
@Check('CHK_garage_operating_hours_day_of_week', 'day_of_week BETWEEN 1 AND 7')
export class GarageOperatingHours {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'garage_id' })
  garageId!: string;

  @Column({ type: 'smallint', name: 'day_of_week' })
  dayOfWeek!: number;

  @Column({ type: 'boolean', name: 'is_open', default: true })
  isOpen!: boolean;

  @Column({ type: 'time', name: 'open_time', nullable: true })
  openTime?: string;

  @Column({ type: 'time', name: 'close_time', nullable: true })
  closeTime?: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => GarageProfile, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'garage_id' })
  garage?: GarageProfile;
}
