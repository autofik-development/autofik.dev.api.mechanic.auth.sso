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

@Entity('mechanic_profiles')
@Index(['mechanicId'])
export class MechanicProfile {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'mechanic_id' })
  mechanicId!: string;

  // Public-facing short identifier for the profile. Random 8-digit number
  // generated at profile creation (see MechanicProfileService.generateMechanicProfileId).
  @Column({ type: 'varchar', name: 'mechanic_profile_id', length: 8, nullable: true, unique: true })
  mechanicProfileId?: string;

  @Column({ type: 'varchar', name: 'full_name', length: 100, nullable: true })
  fullName?: string;

  @Column({ type: 'varchar', name: 'email', length: 255, nullable: true })
  email?: string;

  @Column({ type: 'varchar', name: 'profile_image', length: 255, nullable: true })
  profileImage?: string;

  @Column({ type: 'date', name: 'dob', nullable: true })
  dob?: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => Mechanic, (mechanic) => mechanic.profile, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mechanic_id' })
  mechanic?: Mechanic;
}
