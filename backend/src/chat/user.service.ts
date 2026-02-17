import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from './entities/user.entity';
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
      .where('u.email ILIKE :term OR u.displayName ILIKE :term', { term })
      .orderBy('u.displayName')
      .take(limit)
      .getMany();
  }
}
