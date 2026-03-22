import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

/** Жалобы только на группу или сообщение в группе (как в Telegram). Legacy: `user`. */
export type ContentReportTargetType = 'group' | 'message' | 'user';

/** Актуальные причины — как в UI; в БД могут быть старые строки у legacy-жалоб. */
export type ContentReportReason =
  | 'spam'
  | 'fake'
  | 'violence'
  | 'pornography'
  | 'child_pornography'
  | 'copyright'
  | 'personal_data'
  | 'drugs'
  | 'other'
  | 'harassment'
  | 'hate_or_discrimination'
  | 'sexual_or_nsfw'
  | 'violence_or_danger'
  | 'impersonation'
  | 'scam_or_fraud';

export type ContentReportStatus = 'pending' | 'reviewed' | 'dismissed';

@Entity('content_reports')
export class ContentReport {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column('varchar', { length: 255 })
  reporterId: string;

  @Column('varchar', { length: 16 })
  targetType: ContentReportTargetType;

  /** Группа, к которой относится жалоба (обязательна для новых записей). */
  @Index()
  @Column('uuid', { nullable: true })
  groupId: string | null;

  @Column('varchar', { length: 255, nullable: true })
  groupNameSnapshot: string | null;

  @Column('uuid', { nullable: true })
  conversationId: string | null;

  @Column('uuid', { nullable: true })
  messageId: string | null;

  /** Автор сообщения (только для targetType === message). */
  @Column('varchar', { length: 255, nullable: true })
  reportedUserId: string | null;

  @Column('varchar', { length: 32, nullable: true })
  reportedUsername: string | null;

  @Column('varchar', { length: 255, nullable: true })
  reportedDisplayName: string | null;

  @Column('varchar', { length: 48 })
  reason: ContentReportReason;

  @Column('text', { nullable: true })
  details: string | null;

  @Index()
  @Column('varchar', { length: 16, default: 'pending' })
  status: ContentReportStatus;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;
}
