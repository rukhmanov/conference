import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User, USERNAME_REGEX } from './entities/user.entity';
import type { JwtPayload } from '../auth/jwt-auth.guard';

@Injectable()
export class UserService {
  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
  ) {}

  async findById(id: string): Promise<User | null> {
    return this.userRepo.findOne({ where: { id } });
  }

  async findByUsername(username: string): Promise<User | null> {
    const normalized = username.trim().toLowerCase();
    if (!normalized) return null;
    return this.userRepo.findOne({ where: { username: normalized } });
  }

  /** Проверка доступности никнейма (формат + уникальность). Регистр не учитывается. */
  async isUsernameAvailable(username: string): Promise<boolean> {
    const raw = username.trim().toLowerCase();
    if (!USERNAME_REGEX.test(raw)) return false;
    const existing = await this.userRepo.findOne({ where: { username: raw } });
    return !existing;
  }

  /**
   * Установить никнейм один раз (только если у пользователя ещё нет username).
   * Нельзя изменить после установки.
   */
  async setUsername(userId: string, username: string): Promise<User> {
    const raw = username.trim().toLowerCase();
    if (!USERNAME_REGEX.test(raw)) {
      throw new BadRequestException(
        'Никнейм: только латинские буквы, цифры и подчёркивание, от 5 до 32 символов',
      );
    }
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new BadRequestException('Пользователь не найден');
    if (user.username) {
      throw new BadRequestException('Никнейм уже задан и не может быть изменён');
    }
    const existing = await this.userRepo.findOne({ where: { username: raw } });
    if (existing) throw new ConflictException('Этот никнейм уже занят');
    user.username = raw;
    return this.userRepo.save(user);
  }

  async createOrUpdateFromPayload(payload: JwtPayload): Promise<User> {
    const displayName = payload.name?.trim() || payload.email?.split('@')[0] || payload.sub;
    let user = await this.userRepo.findOne({ where: { id: payload.sub } });
    if (user) {
      user.email = payload.email;
      user.displayName = displayName;
      user.avatarUrl = payload.picture ?? null;
      return this.userRepo.save(user);
    }
    user = this.userRepo.create({
      id: payload.sub,
      email: payload.email,
      displayName,
      avatarUrl: payload.picture ?? null,
    });
    return this.userRepo.save(user);
  }

  async searchByQuery(q: string, limit = 20): Promise<User[]> {
    const term = `%${q.trim()}%`;
    if (!term || term === '%%') return [];
    return this.userRepo
      .createQueryBuilder('u')
      .where(
        'u.email ILIKE :term OR u.displayName ILIKE :term OR (u.username IS NOT NULL AND u.username ILIKE :term)',
        { term },
      )
      .orderBy('u.displayName')
      .take(limit)
      .getMany();
  }
}
