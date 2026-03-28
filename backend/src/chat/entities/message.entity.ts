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

  /** Пересылка: исходное сообщение и автор снимка (имя на момент отправки). */
  @Column('uuid', { nullable: true })
  forwardedFromMessageId: string | null;

  @Column('varchar', { length: 255, nullable: true })
  forwardedFromSenderId: string | null;

  @Column('varchar', { length: 512, nullable: true })
  forwardedFromSenderName: string | null;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;

  /** Время последней правки текста или вложений; null — не редактировалось. */
  @Column({ type: 'timestamp', nullable: true })
  editedAt: Date | null;
}
