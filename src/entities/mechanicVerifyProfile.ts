import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Mechanic } from './mechanic';
import { MechanicProfile } from './mechanicProfile';

@Entity('mechanic_verify_profile')
export class MechanicVerifyProfile {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'mechanic_id' })
  mechanicId!: string;

  @Column({ type: 'uuid', name: 'mechanic_profile_id' })
  mechanicProfileId!: string;

  @Column({ type: 'boolean', name: 'verified', default: false })
  verified!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @ManyToOne(() => Mechanic, (mechanic) => mechanic.verifyProfiles, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mechanic_id' })
  mechanic?: Mechanic;

  @ManyToOne(() => MechanicProfile, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mechanic_profile_id' })
  mechanicProfile?: MechanicProfile;
}
