import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

export type ConversationType = 'direct' | 'group' | 'self';

@Entity('conversations')
@Index(['type', 'userAId', 'userBId'], {
  unique: true,
  where: `"type" = 'direct'`,
})
@Index(['type', 'groupId'], { unique: true, where: `"type" = 'group'` })
@Index(['type', 'userAId'], { unique: true, where: `"type" = 'self'` })
export class Conversation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('varchar', { length: 16 })
  type: ConversationType;

  /** Для direct: нормализованная пара пользователей (userAId < userBId) */
  @Column('varchar', { length: 255, nullable: true })
  userAId: string | null;

  @Column('varchar', { length: 255, nullable: true })
  userBId: string | null;

  /** Для group: ссылка на группу */
  @Column('uuid', { nullable: true })
  groupId: string | null;

  /** Закреплённое сообщение в диалоге (одно на чат). */
  @Column('uuid', { nullable: true })
  pinnedMessageId: string | null;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updatedAt: Date;
}
