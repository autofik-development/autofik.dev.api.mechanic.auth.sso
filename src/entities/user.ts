import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
  OneToOne,
} from 'typeorm';
import { AuthIdentity } from './userAuthIdentity';
import { UserProfile } from './userProfile';
import { Vehicle } from './userVehicle';
import { Device } from './userDevice';
import { OtpVerification } from './userVerifyOtp';
import { VerifyProfile } from './userVerifyProfile';
import { VerifyToken } from './userVerifyToken';
import { GarageProfile } from './userGarageProfile';
import { MechanicRatingLog } from './mechanicRatingLog';
import { Role, LoginType, UserStatus } from '../enum';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  // Public-facing short identifier, distinct from the uuid `id`. Random
  // 8-digit number generated at creation (see UserService.generateUserId).
  @Column({ type: 'varchar', name: 'userId', length: 8, nullable: true, unique: true })
  userId?: string;

  @Column({ type: 'varchar', name: 'authentik_user_id', length: 255, nullable: true, unique: true })
  authentikUserId?: string;

  // OIDC `sub` claim from Authentik tokens (provider sub_mode: hashed_user_id).
  // Needed to resolve back-channel logout_tokens, whose only user reference is
  // this hash — it is not queryable via the Authentik admin API.
  @Column({ type: 'varchar', name: 'authentik_sub', length: 255, nullable: true, unique: true })
  authentikSub?: string;

  @Column({
    type: 'enum',
    enum: Role,
    default: Role.USER,
  })
  role!: Role;

  @Column({ type: 'varchar', name: 'phone_number', length: 20, nullable: true, unique: true })
  phoneNumber?: string;

  @Column({
    type: 'enum',
    enum: LoginType,
    name: 'login_type',
    default: LoginType.TELEGRAM,
  })
  loginType!: LoginType;

  @Column({ type: 'varchar', name: 'referral_code', length: 20, nullable: true, unique: true })
  referralCode?: string;

  // Caller service identity captured from the `service-code` header, set on
  // OTP verification and refreshed on every /verify-token call.
  @Column({ type: 'varchar', name: 'service_code', length: 100, nullable: true })
  serviceCode?: string;

  @Column({
    type: 'enum',
    enum: UserStatus,
    name: 'user_status',
    default: UserStatus.PENDING,
  })
  userStatus!: UserStatus;

  @Column({ type: 'timestamptz', name: 'last_login', nullable: true })
  lastLogin?: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @OneToMany(() => AuthIdentity, (identity) => identity.user)
  authIdentities!: AuthIdentity[];

  @OneToOne(() => UserProfile, (profile) => profile.user)
  profile?: UserProfile;

  @OneToMany(() => Vehicle, (vehicle) => vehicle.user)
  vehicles!: Vehicle[];

  @OneToMany(() => Device, (device) => device.user)
  devices!: Device[];

  @OneToMany(() => OtpVerification, (verifyOtp) => verifyOtp.user)
  verifyOtps!: OtpVerification[];

  @OneToMany(() => VerifyProfile, (verifyProfile) => verifyProfile.user)
  verifyProfiles!: VerifyProfile[];

  @OneToMany(() => VerifyToken, (verifyToken) => verifyToken.user)
  verifyTokens!: VerifyToken[];

  @OneToOne(() => GarageProfile, (garageProfile) => garageProfile.user)
  garageProfile?: GarageProfile;

  @OneToMany(() => MechanicRatingLog, (ratingLog) => ratingLog.user)
  ratingLogs!: MechanicRatingLog[];
}
