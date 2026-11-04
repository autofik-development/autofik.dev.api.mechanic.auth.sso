import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { User } from './user';
import { UserProfile } from './userProfile';

@Entity('verify_profile')
// Unique: a user has exactly one verification record. Also the conflict target
// the upsert in UserService.ensureVerificationRecord relies on, so concurrent
// calls (an image upload racing a vehicle create) collapse into one row.
@Index(['userId'], { unique: true })
@Index(['userProfileId'])
export class VerifyProfile {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @Column({ type: 'uuid', name: 'user_profile_id' })
  userProfileId!: string;

  @Column({ type: 'boolean', default: false })
  verified!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @ManyToOne(() => User, (user) => user.verifyProfiles, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;

  @ManyToOne(() => UserProfile, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_profile_id' })
  userProfile?: UserProfile;
}
