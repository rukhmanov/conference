import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

@Entity('push_devices')
@Index(['userId', 'deviceToken'], { unique: true })
export class PushDevice {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column('varchar', { length: 255 })
  userId: string;

  /** Сей APNs только для ios; android зарезервировано под FCM */
  @Column('varchar', { length: 16 })
  platform: 'ios' | 'android';

  @Column('text')
  deviceToken: string;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updatedAt: Date;
}
