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
import { VerificationStatus } from '../enum';

@Entity('garage_profiles')
@Index(['userId'])
@Index(['verificationStatus'])
@Index(['latitude', 'longitude'])
@Index(['garageCode'])
export class GarageProfile {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @Column({ type: 'varchar', name: 'garage_name', length: 255 })
  garageName!: string;

  @Column({ type: 'varchar', name: 'garage_phone_number', length: 30, nullable: true })
  garagePhoneNumber?: string;

  @Column({ type: 'varchar', name: 'garage_email', length: 50, nullable: true })
  garageEmail?: string;

  @Column({ type: 'varchar', name: 'owner_full_name', length: 255, nullable: true })
  ownerFullName?: string;

  @Column({ type: 'varchar', name: 'owner_phone_number', length: 255, nullable: true })
  ownerPhoneNumber?: string;

  @Column({ type: 'varchar', name: 'owner_email', length: 255, nullable: true })
  ownerEmail?: string;

  @Column({ type: 'text', nullable: true })
  address?: string;

  @Column({ type: 'decimal', name: 'latitude', precision: 10, scale: 8, nullable: true })
  latitude?: string;

  @Column({ type: 'decimal', name: 'longitude', precision: 11, scale: 8, nullable: true })
  longitude?: string;

  @Column({ type: 'text', nullable: true })
  skill?: string;

  @Column({ type: 'text', name: 'vehicle_specialization', nullable: true })
  vehicleSpecialization?: string;

  @Column({ type: 'text', name: 'business_license_url', nullable: true })
  businessLicenseUrl?: string;

  @Column({ type: 'varchar', name: 'garage_code', length: 30, unique: true, nullable: true })
  garageCode?: string;

  @Column({
    type: 'enum',
    name: 'verification_status',
    enum: VerificationStatus,
    default: VerificationStatus.PENDING,
  })
  verificationStatus!: VerificationStatus;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => User, (user) => user.garageProfile, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;
}
