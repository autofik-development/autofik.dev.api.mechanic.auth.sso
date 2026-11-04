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

export interface GeoPoint {
  type: 'Point';
  coordinates: [longitude: number, latitude: number];
}

@Entity('mechanic_locations')
export class MechanicLocation {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'mechanic_id' })
  mechanicId!: string;

  @Column({ type: 'text', name: 'address', nullable: true })
  address?: string;

  @Column({
    type: 'geography',
    name: 'location',
    srid: 4326,
    spatialFeatureType: 'POINT',
    nullable: true,
  })
  location?: GeoPoint;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => Mechanic, (mechanic) => mechanic.locations, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mechanic_id' })
  mechanic?: Mechanic;
}
