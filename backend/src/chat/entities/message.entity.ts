import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';

@Entity('messages')
@Index(['conversationId', 'createdAt'])
export class Message {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column('uuid')
  conversationId: string;

  @Index()
  @Column('varchar', { length: 255 })
  senderId: string;

  @Column('text')
  content: string;

  /** Медиа-вложения: [{ type: 'image'|'video', key: string, url?: string }] */
  @Column('jsonb', { default: () => "'[]'", nullable: true })
  attachments: Array<{ type: 'image' | 'video'; key: string; url?: string }>;

  /** ID сообщения, на которое отвечают (если есть). */
  @Column('uuid', { nullable: true })
  replyToId: string | null;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;
}

