import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
  OneToOne,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { MechanicAuthIdentity } from './mechanicAuthIdentity';
import { MechanicProfile } from './mechanicProfile';
import { MechanicRate } from './mechanicRate';
import { MechanicRatingLog } from './mechanicRatingLog';
import { MechanicSkillService } from './mechanicSkillService';
import { MechanicLocation } from './mechanicLocation';
import { MechanicKyc } from './mechanicVerifyDocument';
import { MechanicDevice } from './mechanicDevice';
import { MechanicVerifyOtp } from './mechanicVerifyOtp';
import { MechanicVerifyProfile } from './mechanicVerifyProfile';
import { MechanicVerifyToken } from './mechanicVerifyToken';
import { GarageProfile } from './userGarageProfile';
import { Role, LoginType, MechanicType } from '../enum';

@Entity('mechanics')
export class Mechanic {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  // Public-facing short identifier, distinct from the uuid `id`. Random
  // 8-digit number generated at creation (see MechanicService.generateMechanicId).
  @Column({ type: 'varchar', name: 'mechanicId', length: 8, nullable: true, unique: true })
  mechanicId?: string;

  @Column({ type: 'varchar', name: 'authentik_user_id', length: 255, nullable: true, unique: true })
  authentikUserId?: string;

  @Column({ type: 'uuid', name: 'garage_id', nullable: true })
  garageId?: string;

  @Column({ type: 'varchar', name: 'phone_number', length: 20, unique: true })
  phoneNumber!: string;

  @Column({
    type: 'enum',
    enum: Role,
    name: 'role',
    default: Role.MECHANIC,
  })
  role!: Role;

  @Column({
    type: 'enum',
    enum: MechanicType,
    name: 'mechanic_type',
    nullable: true,
  })
  mechanicType?: MechanicType;

  @Column({
    type: 'enum',
    enum: LoginType,
    name: 'login_type',
    default: LoginType.TELEGRAM,
  })
  loginType!: LoginType;

  @Column({ type: 'varchar', name: 'referral_code', length: 30, nullable: true, unique: true })
  referralCode?: string;

  // Caller service identity captured from the `service-code` header, set on
  // OTP verification and refreshed on every /verify-token call.
  @Column({ type: 'varchar', name: 'service_code', length: 100, nullable: true })
  serviceCode?: string;

  @Column({ type: 'varchar', name: 'status', length: 10, default: 'offline' })
  status!: 'online' | 'offline';

  @Column({ type: 'timestamptz', name: 'last_login_at', nullable: true })
  lastLoginAt?: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => GarageProfile, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'garage_id' })
  garage?: GarageProfile;

  @OneToMany(() => MechanicAuthIdentity, (identity) => identity.mechanic)
  authIdentities!: MechanicAuthIdentity[];

  @OneToOne(() => MechanicProfile, (profile) => profile.mechanic)
  profile?: MechanicProfile;

  @OneToMany(() => MechanicRate, (rate) => rate.mechanic)
  rates!: MechanicRate[];

  @OneToMany(() => MechanicRatingLog, (ratingLog) => ratingLog.mechanic)
  ratingLogs!: MechanicRatingLog[];

  @OneToMany(() => MechanicSkillService, (skill) => skill.mechanic)
  skillServices!: MechanicSkillService[];

  @OneToMany(() => MechanicLocation, (location) => location.mechanic)
  locations!: MechanicLocation[];

  @OneToOne(() => MechanicKyc, (kyc) => kyc.mechanic)
  kyc?: MechanicKyc;

  @OneToMany(() => MechanicDevice, (device) => device.mechanic)
  devices!: MechanicDevice[];

  @OneToMany(() => MechanicVerifyOtp, (verifyOtp) => verifyOtp.mechanic)
  verifyOtps!: MechanicVerifyOtp[];

  @OneToMany(() => MechanicVerifyProfile, (verifyProfile) => verifyProfile.mechanic)
  verifyProfiles!: MechanicVerifyProfile[];

  @OneToMany(() => MechanicVerifyToken, (verifyToken) => verifyToken.mechanic)
  verifyTokens!: MechanicVerifyToken[];
}
