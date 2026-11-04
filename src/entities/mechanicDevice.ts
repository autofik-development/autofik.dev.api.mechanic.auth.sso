import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { Mechanic } from './mechanic';
import { DeviceStatus } from '../enum';

@Entity('mechanic_devices')
@Index(['mechanicId', 'clientDeviceId'])
export class MechanicDevice {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'mechanic_id' })
  mechanicId!: string;

  @Column({ type: 'varchar', name: 'client_device_id', length: 255 })
  clientDeviceId!: string;

  @Column({ type: 'text', name: 'mechanic_agent', nullable: true })
  mechanicAgent?: string;

  @Column({ type: 'inet', name: 'last_ip', nullable: true })
  lastIp?: string;

  @Column({ type: 'enum', enum: DeviceStatus, default: DeviceStatus.ACTIVE })
  status!: DeviceStatus;

  @Column({ type: 'timestamptz', name: 'last_seen_at', nullable: true })
  lastSeenAt?: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => Mechanic, (mechanic) => mechanic.devices, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mechanic_id' })
  mechanic?: Mechanic;
}
