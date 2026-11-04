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
import { Channel } from '../enum';

@Entity('mechanic_verify_otp')
@Index(['mechanicId'])
@Index(['otpToken'])
export class MechanicVerifyOtp {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'mechanic_id', nullable: true })
  mechanicId?: string;

  @Column({ type: 'enum', enum: Channel, name: 'channel' })
  channel!: Channel;

  @Column({ type: 'boolean', name: 'verified', default: false })
  verified!: boolean;

  @Column({ type: 'varchar', name: 'otp_token', length: 255, nullable: true })
  otpToken?: string;

  @Column({ type: 'timestamptz', name: 'expires_at', nullable: true })
  expiresAt?: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => Mechanic, (mechanic) => mechanic.verifyOtps, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mechanic_id' })
  mechanic?: Mechanic;
}
