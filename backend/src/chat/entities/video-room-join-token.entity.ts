import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

@Entity('video_room_join_tokens')
@Index(['token'], { unique: true })
@Index(['expiresAt'])
export class VideoRoomJoinToken {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('varchar', { length: 255 })
  token: string;

  @Column('varchar', { length: 255 })
  roomName: string;

  @Index()
  @Column('varchar', { length: 255 })
  userId: string;

  @Column({ type: 'timestamp' })
  expiresAt: Date;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;
}
