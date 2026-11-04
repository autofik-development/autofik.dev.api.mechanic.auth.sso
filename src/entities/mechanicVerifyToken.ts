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
import { MechanicDevice } from './mechanicDevice';
import { TokenStatus } from '../enum';

@Entity('mechanic_verify_token')
@Index(['mechanicId'])
@Index(['deviceId'])
@Index(['refreshToken'])
@Index(['authentikSid'])
export class MechanicVerifyToken {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'mechanic_id' })
  mechanicId!: string;

  @Column({ type: 'uuid', name: 'device_id' })
  deviceId!: string;

  @Column({ type: 'boolean', name: 'otp_verified', default: false })
  otpVerified!: boolean;

  @Column({ type: 'boolean', name: 'profile_verified', default: false })
  profileVerified!: boolean;

  @Column({
    type: 'enum',
    enum: TokenStatus,
    default: TokenStatus.UNAUTH,
  })
  status!: TokenStatus;

  @Column({ type: 'boolean', name: 'is_logout', default: false })
  isLogout!: boolean;

  @Column({ type: 'varchar', name: 'refresh_token', length: 255, nullable: true })
  refreshToken?: string | null;

  @Column({ type: 'varchar', name: 'authentik_sid', length: 255, nullable: true })
  authentikSid?: string | null;

  @Column({ type: 'varchar', name: 'authentik_session_uuid', length: 255, nullable: true })
  authentikSessionUuid?: string | null;

  @Column({ type: 'timestamptz', name: 'expires_at', nullable: true })
  expiresAt?: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => Mechanic, (mechanic) => mechanic.verifyTokens, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mechanic_id' })
  mechanic?: Mechanic;

  @ManyToOne(() => MechanicDevice, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'device_id' })
  device?: MechanicDevice;
}
