import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

@Entity('video_rooms')
@Index(['conversationId'], { unique: true })
@Index(['livekitRoomName'], { unique: true })
export class VideoRoom {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  conversationId: string;

  @Column('varchar', { length: 255 })
  livekitRoomName: string;

  @Column('varchar', { length: 255 })
  createdById: string;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;
}
