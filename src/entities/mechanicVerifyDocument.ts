import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Mechanic } from './mechanic';
import { KycStatus } from '../enum';

@Entity('mechanic_verify_documents')
export class MechanicKyc {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'mechanic_id' })
  mechanicId!: string;

  @Column({ type: 'varchar', name: 'selfie_path', length: 255, nullable: true })
  selfiePath?: string;

  @Column({ type: 'varchar', name: 'work_video_path', length: 255, nullable: true })
  workVideoPath?: string;

  @Column({ type: 'varchar', name: 'identity_card_path', length: 255, nullable: true })
  nationalIdPath?: string;

  @Column({
    type: 'enum',
    enum: KycStatus,
    name: 'status',
    default: KycStatus.PENDING,
  })
  status!: KycStatus;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => Mechanic, (mechanic) => mechanic.kyc, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mechanic_id' })
  mechanic?: Mechanic;
}
