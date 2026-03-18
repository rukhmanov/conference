import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

@Entity('messages')
@Index(['conversationId', 'seq'])
export class Message {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column('uuid')
  conversationId: string;

  /**
   * Монотонный порядковый номер сообщения внутри conversation.
   * Используется для read-cursor вместо timestamps (не зависит от timezone).
   */
  @Index()
  @Column({ type: 'bigint', nullable: true })
  seq: number;

  @Index()
  @Column('varchar', { length: 255 })
  senderId: string;

  @Column('text')
  content: string;

  /** Медиа-вложения: [{ type: 'image'|'video'|'voice', key: string, url?: string, durationMs?: number }] */
  @Column('jsonb', { default: () => "'[]'", nullable: true })
  attachments: Array<{
    type: 'image' | 'video' | 'voice';
    key: string;
    url?: string;
    durationMs?: number;
  }>;

  /** ID сообщения, на которое отвечают (если есть). */
  @Column('uuid', { nullable: true })
  replyToId: string | null;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;
}
