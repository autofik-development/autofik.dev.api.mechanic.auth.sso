import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { Mechanic } from './mechanic';

@Entity('mechanic_skill_services')
@Index(['mechanicId'])
export class MechanicSkillService {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'mechanic_id' })
  mechanicId!: string;

  @Column({ type: 'int', name: 'service_radius_km', nullable: true })
  serviceRadiusKm?: number;

  @Column({ type: 'text', array: true, name: 'skill_tag' })
  skillTag!: string[];

  @Column({ type: 'text', array: true, name: 'vehicle_specializations', nullable: true })
  vehicleSpecializations?: string[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @ManyToOne(() => Mechanic, (mechanic) => mechanic.skillServices, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mechanic_id' })
  mechanic?: Mechanic;
}
