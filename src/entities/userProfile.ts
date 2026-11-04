import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToOne,
  JoinColumn,
} from 'typeorm';
import { User } from './user';
import { UserGender } from '../enum';

@Entity('user_profiles')
export class UserProfile {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  // Public-facing short identifier for the profile. Random 8-digit number
  // generated at profile creation (see UserService.generateUserProfileId).
  @Column({ type: 'varchar', name: 'user_profile_id', length: 8, nullable: true, unique: true })
  userProfileId?: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  username?: string;

  @Column({ name: 'profile_image', type: 'text', nullable: true })
  profileImage?: string;

  @Column({ type: 'enum', enum: UserGender, nullable: true })
  gender?: UserGender;

  @Column({ type: 'date', nullable: true })
  dob?: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @OneToOne(() => User, (user) => user.profile, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: User;
}
