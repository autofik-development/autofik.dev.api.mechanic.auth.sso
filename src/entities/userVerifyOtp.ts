import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { User } from './user';
import { Channel } from '../enum';

@Entity('verify_otp')
@Index(['userId'])
@Index(['otpToken'])
export class OtpVerification {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'user_id', nullable: true })
  userId?: string;

  @Column({ type: 'enum', enum: Channel, name: 'channel' })
  channel!: Channel;

  @Column({ type: 'boolean', name: 'verified', default: false })
  verified!: boolean;

  @Column({ type: 'varchar', length: 255, name: 'otp_token', nullable: true })
  otpToken?: string;

  @Column({ type: 'timestamptz', name: 'otp_token_exp', nullable: true })
  otpTokenExp?: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => User, (user) => user.verifyOtps, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;
}
