import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

@Entity('conversation_participants')
@Index(['conversationId', 'userId'], { unique: true })
export class ConversationParticipant {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column('uuid')
  conversationId: string;

  @Index()
  @Column('varchar', { length: 255 })
  userId: string;

  @CreateDateColumn({ type: 'timestamp' })
  joinedAt: Date;

  /**
   * Монотонный read-cursor: до какого `Message.seq` участник дочитал.
   * Используется вместо timestamp (timezone-safe).
   */
  @Column({ type: 'bigint', nullable: true })
  lastReadSeq: number | null;

  /**
   * Архив для конкретного пользователя.
   * Если значение != null, этот пользователь не видит диалог в основном списке.
   */
  @Column({ type: 'timestamp', nullable: true })
  archivedAt: Date | null;

  // Старое поле оставляем на случай совместимости отладочных данных.
  @Column({ type: 'timestamp', nullable: true })
  lastReadAt: Date | null;
}
