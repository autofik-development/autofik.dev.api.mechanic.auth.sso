import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';

// One row per self-service account deletion. Deliberately has no relation to
// `mechanics`: the row it describes no longer exists.
@Entity('deleted_mechanic')
export class DeletedMechanic {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  // The deleted mechanics.id, which is also the folder name of its files in MinIO.
  @Column({ type: 'uuid', name: 'mechanic_uuid' })
  mechanicUuid!: string;

  // The public 8-digit mechanics.mechanicId.
  @Column({ type: 'varchar', name: 'mechanic_id', length: 8, nullable: true })
  MechanicId?: string;

  @Column({ type: 'varchar', name: 'authentik_id', length: 255, nullable: true })
  authentikUserId?: string;

  @Column({ type: 'varchar', name: 'phone_number', length: 20 })
  phoneNumber!: string;

  @Column({ type: 'varchar', name: 'full_name', length: 100, nullable: true })
  fullName?: string;

  @Column({ type: 'varchar', name: 'reason', length: 500 })
  reason!: string;

  @Column({ type: 'timestamptz', name: 'account_created_at' })
  accountCreatedAt!: Date;

  @CreateDateColumn({ type: 'timestamptz', name: 'deleted_at' })
  deletedAt!: Date;
}
