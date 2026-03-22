import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

export type FriendshipStatus = 'pending' | 'accepted' | 'blocked';

/**
 * Одна запись на пару пользователей.
 * Пара нормализуется: userAId < userBId (лексикографически).
 */
@Entity('friendships')
@Index(['userAId', 'userBId'], { unique: true })
export class Friendship {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Меньший id пары */
  @Column('varchar', { length: 255 })
  userAId: string;

  /** Больший id пары */
  @Column('varchar', { length: 255 })
  userBId: string;

  /** Кто отправил запрос (для pending) */
  @Column('varchar', { length: 255 })
  requesterId: string;

  /** Кто заблокировал (для blocked), иначе null */
  @Column('varchar', { length: 255, nullable: true })
  blockedById: string | null;

  /**
   * Оба нажали «заблокировать» (ответная блокировка). Иначе по полю blockedById
   * виден только последний блокирующий, и первый ошибочно получает blocked_by_them.
   */
  @Column('boolean', { default: false })
  mutualBlock: boolean;

  @Column('varchar', { length: 16 })
  status: FriendshipStatus;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updatedAt: Date;
}
