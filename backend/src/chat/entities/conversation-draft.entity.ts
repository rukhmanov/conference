import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  UpdateDateColumn,
  Index,
} from 'typeorm';

@Entity('conversation_drafts')
@Index(['userId', 'conversationId'], { unique: true })
export class ConversationDraft {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('varchar', { length: 255 })
  userId: string;

  @Column('uuid')
  conversationId: string;

  @Column('text', { default: '' })
  body: string;

  @UpdateDateColumn({ type: 'timestamp' })
  updatedAt: Date;
}
