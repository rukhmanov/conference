import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
  Unique,
} from 'typeorm';

@Entity('saved_messages')
@Unique(['userId', 'messageId'])
export class SavedMessage {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column('varchar', { length: 255 })
  userId: string;

  @Index()
  @Column('uuid')
  messageId: string;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;
}
