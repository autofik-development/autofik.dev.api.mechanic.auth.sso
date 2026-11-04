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
import { User } from './user';
import { Device } from './userDevice';
import { TokenStatus } from '../enum';

@Entity('verify_token')
@Index(['userId'])
@Index(['deviceId'])
@Index(['refreshToken'])
@Index(['authentikSid'])
export class VerifyToken {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @Column({ type: 'uuid', name: 'device_id' })
  deviceId!: string;

  @Column({ type: 'boolean', name: 'otp_verify', default: false })
  otpVerify!: boolean;

  @Column({ type: 'boolean', name: 'profile_verify', default: false })
  profileVerify!: boolean;

  @Column({ type: 'enum', enum: TokenStatus, default: TokenStatus.UNAUTH })
  status!: TokenStatus;

  @Column({ type: 'boolean', name: 'is_logout', default: false })
  isLogout!: boolean;

  @Column({ type: 'varchar', length: 255, name: 'refresh_token', nullable: true })
  refreshToken?: string | null;

  // OIDC `sid` claim from this session's access token — the per-device handle
  // Authentik puts in back-channel logout_tokens. Lets a sid-carrying
  // notification revoke exactly one device's session instead of all of them.
  @Column({ type: 'varchar', length: 255, name: 'authentik_sid', nullable: true })
  authentikSid?: string | null;

  // uuid of the Authentik authenticated session this login created, captured
  // right after the login flow (the sid cannot be matched via the API). Lets
  // logout delete exactly this device's Authentik session.
  @Column({ type: 'varchar', length: 255, name: 'authentik_session_uuid', nullable: true })
  authentikSessionUuid?: string | null;

  @Column({ type: 'timestamp', name: 'expires_at', nullable: true })
  expiresAt?: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => User, (user) => user.verifyTokens, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;

  @ManyToOne(() => Device, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'device_id' })
  device?: Device;
}
