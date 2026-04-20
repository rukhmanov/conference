import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  type DirectBlockStatus,
  directBlockStatusFromRow,
  peerRestrictsViewerInDirect,
} from './block-status.util';
import { Friendship } from './entities/friendship.entity';
import { User } from './entities/user.entity';

/** Связь «контакты» между двумя пользователями (для UI), без учёта блокировки. */
export type FriendshipRelation =
  | 'none'
  | 'accepted'
  | 'pending_sent'
  | 'pending_received';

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

  async listOutgoingRequests(
    currentUserId: string,
  ): Promise<{ friendshipId: string; to: User }[]> {
    const rows = await this.friendshipRepo.find({
      where: [
        { userAId: currentUserId, status: 'pending' },
        { userBId: currentUserId, status: 'pending' },
      ],
      order: { createdAt: 'DESC' },
      take: 200,
    });
    const outgoing = rows.filter((r) => r.requesterId === currentUserId);
    const toIds = outgoing.map((r) =>
      r.userAId === currentUserId ? r.userBId : r.userAId,
    );
    if (!toIds.length) return [];
    const users = await this.userRepo.find({ where: { id: In(toIds) } });
    const byId = new Map(users.map((u) => [u.id, u]));
    return outgoing
      .map((r) => {
        const tid = r.userAId === currentUserId ? r.userBId : r.userAId;
        return { friendshipId: r.id, to: byId.get(tid) };
      })
      .filter((x): x is { friendshipId: string; to: User } => !!x.to);
  }

  async countIncomingPending(currentUserId: string): Promise<number> {
    return this.friendshipRepo
      .createQueryBuilder('f')
      .where('f.status = :st', { st: 'pending' })
      .andWhere('(f.userAId = :uid OR f.userBId = :uid)', {
        uid: currentUserId,
      })
      .andWhere('f.requesterId != :uid', { uid: currentUserId })
      .getCount();
  }

  async countOutgoingPending(currentUserId: string): Promise<number> {
    return this.friendshipRepo
      .createQueryBuilder('f')
      .where('f.status = :st', { st: 'pending' })
      .andWhere('(f.userAId = :uid OR f.userBId = :uid)', {
        uid: currentUserId,
      })
      .andWhere('f.requesterId = :uid', { uid: currentUserId })
      .getCount();
  }

  /** Для профиля / лички: не «accepted», если запись в статусе blocked. */
  async getFriendshipRelation(
    viewerId: string,
    otherUserId: string,
  ): Promise<FriendshipRelation> {
    if (!viewerId || !otherUserId || viewerId === otherUserId) return 'none';
    const pair = normalizePair(viewerId, otherUserId);
    const row = await this.friendshipRepo.findOne({ where: pair });
    if (!row) return 'none';
    if (row.status === 'blocked') return 'none';
    if (row.status === 'accepted') return 'accepted';
    if (row.status === 'pending') {
      return row.requesterId === viewerId ? 'pending_sent' : 'pending_received';
    }
    return 'none';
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

  /** Получатель отклоняет входящую заявку (удаляет запись pending). */
  async declineRequest(currentUserId: string, friendId: string): Promise<void> {
    const otherId = friendId?.trim();
    if (!otherId) throw new BadRequestException('friendId is required');
    if (otherId === currentUserId)
      throw new BadRequestException('Invalid friendId');
    const pair = normalizePair(currentUserId, otherId);
    const row = await this.friendshipRepo.findOne({ where: pair });
    if (!row) throw new NotFoundException('Friend request not found');
    if (row.status !== 'pending') {
      throw new ForbiddenException('Not a pending friend request');
    }
    if (row.requesterId === currentUserId) {
      throw new ForbiddenException('Cannot decline your own request');
    }
    await this.friendshipRepo.remove(row);
  }

  /** Отправитель отзывает исходящую заявку. */
  async revokeRequest(currentUserId: string, friendId: string): Promise<void> {
    const otherId = friendId?.trim();
    if (!otherId) throw new BadRequestException('friendId is required');
    if (otherId === currentUserId)
      throw new BadRequestException('Invalid friendId');
    const pair = normalizePair(currentUserId, otherId);
    const row = await this.friendshipRepo.findOne({ where: pair });
    if (!row) throw new NotFoundException('Friend request not found');
    if (row.status !== 'pending') {
      throw new ForbiddenException('Not a pending friend request');
    }
    if (row.requesterId !== currentUserId) {
      throw new ForbiddenException('Only the requester can revoke');
    }
    await this.friendshipRepo.remove(row);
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

  /**
   * Заблокировать пользователя (как в Telegram: заблокированный не видит ваш профиль/медиа в личке и не может писать вам).
   */
  async block(currentUserId: string, otherUserId: string): Promise<Friendship> {
    const otherId = otherUserId?.trim();
    if (!otherId) throw new BadRequestException('friendId is required');
    if (otherId === currentUserId)
      throw new BadRequestException('Cannot block yourself');
    await this.ensureUserExists(otherId);
    const pair = normalizePair(currentUserId, otherId);
    const existing = await this.friendshipRepo.findOne({ where: pair });
    if (existing?.status === 'blocked') {
      if (existing.blockedById === currentUserId) return existing;
      // Взаимная блокировка: можно «заблокировать в ответ», даже если сначала заблокировали вас.
      existing.blockedById = currentUserId;
      existing.mutualBlock = true;
      return this.friendshipRepo.save(existing);
    }
    const row =
      existing ??
      this.friendshipRepo.create({
        ...pair,
        requesterId: currentUserId,
        blockedById: null,
        status: 'pending',
      });
    row.status = 'blocked';
    row.blockedById = currentUserId;
    row.mutualBlock = false;
    return this.friendshipRepo.save(row);
  }

  /**
   * Снять блокировку с вашей стороны.
   * При взаимной блокировке запись не удаляем: снимается только ваш «слой»,
   * в паре остаётся односторонняя блокировка со стороны собеседника.
   */
  async unblock(currentUserId: string, otherUserId: string): Promise<void> {
    const otherId = otherUserId?.trim();
    if (!otherId) throw new BadRequestException('friendId is required');
    if (otherId === currentUserId)
      throw new BadRequestException('Invalid friendId');
    const pair = normalizePair(currentUserId, otherId);
    const row = await this.friendshipRepo.findOne({ where: pair });
    if (!row || row.status !== 'blocked')
      throw new NotFoundException('Block not found');
    if (row.mutualBlock) {
      const inPair =
        currentUserId === row.userAId || currentUserId === row.userBId;
      if (!inPair) {
        throw new ForbiddenException('You did not block this user');
      }
      const partnerId =
        currentUserId === row.userAId ? row.userBId : row.userAId;
      row.mutualBlock = false;
      row.blockedById = partnerId;
      await this.friendshipRepo.save(row);
      return;
    }
    if (row.blockedById !== currentUserId) {
      throw new ForbiddenException('You did not block this user');
    }
    await this.friendshipRepo.remove(row);
  }

  /** Статус блокировки с точки зрения `viewerId` относительно `otherUserId`. */
  async getBlockStatus(
    viewerId: string,
    otherUserId: string,
  ): Promise<DirectBlockStatus> {
    if (!viewerId || !otherUserId || viewerId === otherUserId) return 'none';
    const pair = normalizePair(viewerId, otherUserId);
    const row = await this.friendshipRepo.findOne({ where: pair });
    return directBlockStatusFromRow(row, viewerId);
  }

  /**
   * Скрывать ли «личные» данные профиля `profileOwnerId` для зрителя `viewerId`
   * (заблокированный не видит фото, last seen, bio у того, кто его заблокировал).
   */
  async shouldHideProfileFromOwner(
    profileOwnerId: string,
    viewerId: string,
  ): Promise<boolean> {
    const s = await this.getBlockStatus(viewerId, profileOwnerId);
    return peerRestrictsViewerInDirect(s);
  }

  /** Нельзя отправлять сообщения в личку, если собеседник заблокировал вас. */
  async assertCanSendDirectMessage(
    senderId: string,
    conversation: {
      type: string;
      userAId: string | null;
      userBId: string | null;
    },
  ): Promise<void> {
    if (conversation.type !== 'direct') return;
    const a = conversation.userAId;
    const b = conversation.userBId;
    if (!a || !b) return;
    const partnerId = a === senderId ? b : b === senderId ? a : null;
    if (!partnerId) return;
    const st = await this.getBlockStatus(senderId, partnerId);
    if (peerRestrictsViewerInDirect(st)) {
      throw new ForbiddenException('This user has blocked you');
    }
  }
}
