import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { randomBytes } from 'crypto';

/** Генерирует короткий токен для ссылки-приглашения (URL-safe). */
export function generateInviteToken(): string {
  return randomBytes(12).toString('base64url');
}

@Entity('groups')
export class Group {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column('varchar', { length: 255 })
  name: string;

  @Column('varchar', { length: 512, nullable: true })
  avatarUrl: string | null;

  @Index()
  @Column('varchar', { length: 255 })
  createdById: string;

  /** Уникальный токен для входа по ссылке (например t.me/c/xxx). */
  @Index({ unique: true })
  @Column('varchar', { length: 32, nullable: true })
  inviteToken: string | null;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updatedAt: Date;
}

