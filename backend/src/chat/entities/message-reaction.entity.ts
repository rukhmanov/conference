import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
  Unique,
} from 'typeorm';

@Entity('message_reactions')
@Unique(['messageId', 'userId'])
export class MessageReaction {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column('uuid')
  messageId: string;

  @Column('varchar', { length: 255 })
  userId: string;

  /** Один emoji / кластер (до 32 символов UTF-16). */
  @Column('varchar', { length: 32 })
  emoji: string;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;
}
