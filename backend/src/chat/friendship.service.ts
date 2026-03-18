import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Friendship } from './entities/friendship.entity';
import { User } from './entities/user.entity';

function normalizePair(
  a: string,
  b: string,
): { userAId: string; userBId: string } {
  return a < b ? { userAId: a, userBId: b } : { userAId: b, userBId: a };
}

@Injectable()
export class FriendshipService {
  constructor(
    @InjectRepository(Friendship)
    private readonly friendshipRepo: Repository<Friendship>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
  ) {}

  private async ensureUserExists(userId: string): Promise<void> {
    const exists = await this.userRepo.exist({ where: { id: userId } });
    if (!exists) throw new NotFoundException('User not found');
  }

  async listFriends(currentUserId: string): Promise<User[]> {
    const rows = await this.friendshipRepo.find({
      where: [
        { userAId: currentUserId, status: 'accepted' },
        { userBId: currentUserId, status: 'accepted' },
      ],
      order: { updatedAt: 'DESC' },
      take: 200,
    });
    const friendIds = rows.map((f) =>
      f.userAId === currentUserId ? f.userBId : f.userAId,
    );
    if (!friendIds.length) return [];
    return this.userRepo.find({
      where: { id: In(friendIds) },
    });
  }

  async listIncomingRequests(
    currentUserId: string,
  ): Promise<{ friendshipId: string; from: User }[]> {
    const rows = await this.friendshipRepo.find({
      where: [
        { userAId: currentUserId, status: 'pending' },
        { userBId: currentUserId, status: 'pending' },
      ],
      order: { createdAt: 'DESC' },
      take: 200,
    });
    const incoming = rows.filter((r) => r.requesterId !== currentUserId);
    const fromIds = incoming.map((r) => r.requesterId);
    if (!fromIds.length) return [];
    const users = await this.userRepo.find({ where: { id: In(fromIds) } });
    const byId = new Map(users.map((u) => [u.id, u]));
    return incoming
      .map((r) => ({ friendshipId: r.id, from: byId.get(r.requesterId) }))
      .filter((x): x is { friendshipId: string; from: User } => !!x.from);
  }

  async request(currentUserId: string, friendId: string): Promise<Friendship> {
    const otherId = friendId?.trim();
    if (!otherId) throw new BadRequestException('friendId is required');
    if (otherId === currentUserId)
      throw new BadRequestException('Cannot add yourself');
    await this.ensureUserExists(otherId);

    const pair = normalizePair(currentUserId, otherId);
    const existing = await this.friendshipRepo.findOne({ where: pair });
    if (existing) {
      if (existing.status === 'blocked') {
        if (existing.blockedById === currentUserId) {
          throw new ForbiddenException('You blocked this user');
        }
        throw new ForbiddenException('You are blocked');
      }
      return existing;
    }

    const row = this.friendshipRepo.create({
      ...pair,
      requesterId: currentUserId,
      blockedById: null,
      status: 'pending',
    });
    return this.friendshipRepo.save(row);
  }

  async accept(currentUserId: string, friendId: string): Promise<Friendship> {
    const otherId = friendId?.trim();
    if (!otherId) throw new BadRequestException('friendId is required');
    if (otherId === currentUserId)
      throw new BadRequestException('Invalid friendId');
    const pair = normalizePair(currentUserId, otherId);
    const row = await this.friendshipRepo.findOne({ where: pair });
    if (!row) throw new NotFoundException('Friend request not found');
    if (row.status === 'blocked')
      throw new ForbiddenException('Friendship blocked');
    if (row.status === 'accepted') return row;
    if (row.requesterId === currentUserId) {
      throw new ForbiddenException('Cannot accept your own request');
    }
    row.status = 'accepted';
    row.blockedById = null;
    return this.friendshipRepo.save(row);
  }

  async remove(currentUserId: string, friendId: string): Promise<void> {
    const otherId = friendId?.trim();
    if (!otherId) throw new BadRequestException('friendId is required');
    if (otherId === currentUserId)
      throw new BadRequestException('Invalid friendId');
    const pair = normalizePair(currentUserId, otherId);
    const row = await this.friendshipRepo.findOne({ where: pair });
    if (!row) throw new NotFoundException('Friendship not found');
    if (row.status !== 'accepted') throw new ForbiddenException('Not a friend');
    await this.friendshipRepo.remove(row);
  }
}
