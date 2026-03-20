import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

/** Формат никнейма: только латиница, цифры, подчёркивание (как в Telegram). Нельзя изменить после установки. */
export const USERNAME_REGEX = /^[a-z0-9_]{5,32}$/;

@Entity('users')
export class User {
  @PrimaryColumn('varchar', { length: 255 })
  id: string;

  /** Уникальный никнейм (латиница, 5–32 символа). Задаётся при завершении регистрации, потом неизменяем. */
  @Column('varchar', { length: 32, nullable: true, unique: true })
  @Index('users_username_unique', { unique: true })
  username: string | null;

  @Column('varchar', { length: 255, nullable: true })
  email: string | null;

  @Column('varchar', { length: 255, nullable: true })
  displayName: string | null;

  @Column('varchar', { length: 512, nullable: true })
  avatarUrl: string | null;

  /** Текст «о себе» для публичного профиля; задаётся в настройках. */
  @Column('varchar', { length: 2000, nullable: true })
  bio: string | null;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updatedAt: Date;

  /** Время ухода из сети (когда закрыты все сокеты чата); обновляется на disconnect. */
  @Column({ type: 'timestamp', nullable: true })
  lastSeenAt: Date | null;
}
