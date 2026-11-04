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
import { AuthProvider } from '../enum';

@Entity('mechanic_auth_identities')
@Index(['provider', 'providerUserId'])
export class MechanicAuthIdentity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'mechanic_id' })
  mechanicId!: string;

  @Column({
    type: 'enum',
    enum: AuthProvider,
  })
  provider!: AuthProvider;

  @Column({ type: 'varchar', name: 'provider_user_id', length: 255 })
  providerUserId!: string;

  @Column({ type: 'varchar', name: 'provider_username', length: 255, nullable: true })
  providerUsername?: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => Mechanic, (mechanic) => mechanic.authIdentities, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mechanic_id' })
  mechanic?: Mechanic;
}
