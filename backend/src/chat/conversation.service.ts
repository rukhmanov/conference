import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Conversation } from './entities/conversation.entity';
import { ConversationParticipant } from './entities/conversation-participant.entity';
import { Group } from './entities/group.entity';
import { User } from './entities/user.entity';
import { Message } from './entities/message.entity';

function normalizePair(
  a: string,
  b: string,
): { userAId: string; userBId: string } {
  return a < b ? { userAId: a, userBId: b } : { userAId: b, userBId: a };
}

@Injectable()
export class ConversationService {
  constructor(
    @InjectRepository(Conversation)
    private readonly convoRepo: Repository<Conversation>,
    @InjectRepository(ConversationParticipant)
    private readonly partRepo: Repository<ConversationParticipant>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(Group) private readonly groupRepo: Repository<Group>,
    @InjectRepository(Message) private readonly msgRepo: Repository<Message>,
  ) {}

  async ensureParticipant(
    conversationId: string,
    userId: string,
  ): Promise<void> {
    const ok = await this.partRepo.exist({ where: { conversationId, userId } });
    if (!ok) throw new ForbiddenException('Not a participant');
  }

  /** Обновляет lastReadAt текущего участника. Возвращает обновлённый lastReadAt. */
  async markAsRead(conversationId: string, userId: string): Promise<Date> {
    await this.ensureParticipant(conversationId, userId);
    const part = await this.partRepo.findOne({
      where: { conversationId, userId },
    });
    if (!part) throw new NotFoundException('Participant not found');
    const now = new Date();
    part.lastReadAt = now;
    await this.partRepo.save(part);
    return now;
  }

  async getOrCreateSelf(userId: string): Promise<Conversation> {
    const existing = await this.convoRepo.findOne({
      where: { type: 'self', userAId: userId, userBId: userId },
    });
    if (existing) return existing;

    const convo = await this.convoRepo.save(
      this.convoRepo.create({
        type: 'self',
        userAId: userId,
        userBId: userId,
        groupId: null,
      }),
    );
    await this.partRepo.save(
      this.partRepo.create({
        conversationId: convo.id,
        userId,
        lastReadAt: null,
      }),
    );
    return convo;
  }

  async getOrCreateDirect(
    currentUserId: string,
    otherUserId: string,
  ): Promise<Conversation> {
    const other = otherUserId?.trim();
    if (!other) throw new BadRequestException('otherUserId is required');
    if (other === currentUserId)
      throw new BadRequestException('Invalid otherUserId');
    const exists = await this.userRepo.exist({ where: { id: other } });
    if (!exists) throw new NotFoundException('User not found');

    const pair = normalizePair(currentUserId, other);
    const existing = await this.convoRepo.findOne({
      where: { type: 'direct', ...pair },
    });
    if (existing) return existing;

    const convo = await this.convoRepo.save(
      this.convoRepo.create({
        type: 'direct',
        userAId: pair.userAId,
        userBId: pair.userBId,
        groupId: null,
      }),
    );
    await this.partRepo.save([
      this.partRepo.create({
        conversationId: convo.id,
        userId: currentUserId,
        lastReadAt: null,
      }),
      this.partRepo.create({
        conversationId: convo.id,
        userId: other,
        lastReadAt: null,
      }),
    ]);
    return convo;
  }

  async getConversation(conversationId: string, userId: string) {
    await this.ensureParticipant(conversationId, userId);
    const convo = await this.convoRepo.findOne({
      where: { id: conversationId },
    });
    if (!convo) throw new NotFoundException('Conversation not found');

    const participants = await this.partRepo.find({
      where: { conversationId },
    });
    const ids = participants.map((p) => p.userId);
    const users = ids.length ? await this.userRepo.findBy({ id: In(ids) }) : [];
    const group =
      convo.type === 'group' && convo.groupId
        ? await this.groupRepo.findOne({ where: { id: convo.groupId } })
        : null;

    return {
      id: convo.id,
      type: convo.type,
      group: group
        ? { id: group.id, name: group.name, avatarUrl: group.avatarUrl }
        : null,
      participants: participants.map((p) => ({
        userId: p.userId,
        joinedAt: p.joinedAt,
        lastReadAt: p.lastReadAt,
        user: (() => {
          const u = users.find((x) => x.id === p.userId);
          return u
            ? {
                id: u.id,
                email: u.email,
                displayName: u.displayName,
                avatarUrl: u.avatarUrl,
                username: u.username ?? null,
              }
            : null;
        })(),
      })),
      createdAt: convo.createdAt,
      updatedAt: convo.updatedAt,
    };
  }

  private async lastMessagesByConversationIds(
    conversationIds: string[],
  ): Promise<Map<string, Message>> {
    if (!conversationIds.length) return new Map();
    // Достаём "последнее сообщение" в лоб: одним запросом по всем, потом выберем максимальное по createdAt.
    const rows = await this.msgRepo.find({
      where: { conversationId: In(conversationIds) },
      order: { createdAt: 'DESC' },
      take: 1000,
    });
    const map = new Map<string, Message>();
    for (const m of rows) {
      if (!map.has(m.conversationId)) map.set(m.conversationId, m);
    }
    return map;
  }

  async listConversations(userId: string) {
    const selfConvo = await this.getOrCreateSelf(userId);

    const parts = await this.partRepo.find({
      where: { userId },
      order: { joinedAt: 'DESC' },
      take: 300,
    });
    const lastReadAtByConversationId = new Map<string, string | null>(
      parts.map((p) => [
        p.conversationId,
        p.lastReadAt ? p.lastReadAt.toISOString() : null,
      ]),
    );
    // Для self-конверсей мы не используем unread, поэтому lastReadAt можно считать null.
    lastReadAtByConversationId.set(selfConvo.id, null);

    const ids = [
      ...new Set([selfConvo.id, ...parts.map((p) => p.conversationId)]),
    ];

    const convos = await this.convoRepo.findBy({ id: In(ids) });
    const directOtherIds = convos
      .filter((c) => c.type === 'direct')
      .map((c) =>
        c.userAId === userId
          ? c.userBId
          : c.userBId === userId
            ? c.userAId
            : null,
      )
      .filter((x): x is string => !!x);
    const groupIds = convos
      .filter((c) => c.type === 'group' && !!c.groupId)
      .map((c) => c.groupId!)
      .filter(Boolean);

    const [others, groups, lastMsg, unreadRows] = await Promise.all([
      directOtherIds.length
        ? this.userRepo.findBy({ id: In(directOtherIds) })
        : Promise.resolve([]),
      groupIds.length
        ? this.groupRepo.findBy({ id: In(groupIds) })
        : Promise.resolve([]),
      this.lastMessagesByConversationIds(ids),
      this.msgRepo
        .createQueryBuilder('m')
        .innerJoin(
          ConversationParticipant,
          'cp',
          'cp.conversationId = m.conversationId AND cp.userId = :userId',
          { userId },
        )
        .where('m.conversationId IN (:...ids)', { ids })
        .andWhere('m.senderId <> :userId', { userId })
        .andWhere('(cp.lastReadAt IS NULL OR m.createdAt > cp.lastReadAt)')
        .select('m.conversationId', 'conversationId')
        .addSelect('COUNT(m.id)', 'unreadCount')
        .groupBy('m.conversationId')
        .getRawMany<{ conversationId: string; unreadCount: string }>(),
    ]);
    const otherById = new Map(others.map((u) => [u.id, u]));
    const groupById = new Map(groups.map((g) => [g.id, g]));
    const unreadCountByConversationId = new Map(
      unreadRows.map((r) => [
        r.conversationId,
        Number.parseInt(String(r.unreadCount), 10),
      ]),
    );

    return convos
      .map((c) => {
        if (c.type === 'self') {
          return {
            id: c.id,
            type: c.type,
            title: 'Избранное',
            avatarUrl: null,
            myLastReadAt: null,
            lastMessage: (() => {
              const m = lastMsg.get(c.id);
              return m
                ? {
                    id: m.id,
                    content: m.content,
                    createdAt: m.createdAt,
                    senderId: m.senderId,
                  }
                : null;
            })(),
            unreadCount: 0,
            updatedAt: c.updatedAt,
          };
        }
        if (c.type === 'direct') {
          const otherId =
            c.userAId === userId
              ? c.userBId
              : c.userBId === userId
                ? c.userAId
                : null;
          const u = otherId ? otherById.get(otherId) : null;
          return {
            id: c.id,
            type: c.type,
            title: u?.displayName ?? 'Диалог',
            avatarUrl: u?.avatarUrl ?? null,
            otherUserId: otherId,
            myLastReadAt: lastReadAtByConversationId.get(c.id) ?? null,
            unreadCount: unreadCountByConversationId.get(c.id) ?? 0,
            lastMessage: (() => {
              const m = lastMsg.get(c.id);
              return m
                ? {
                    id: m.id,
                    content: m.content,
                    createdAt: m.createdAt,
                    senderId: m.senderId,
                  }
                : null;
            })(),
            updatedAt: c.updatedAt,
          };
        }
        const g = c.groupId ? groupById.get(c.groupId) : null;
        return {
          id: c.id,
          type: c.type,
          title: g?.name ?? 'Группа',
          avatarUrl: g?.avatarUrl ?? null,
          groupId: c.groupId,
          myLastReadAt: lastReadAtByConversationId.get(c.id) ?? null,
          unreadCount: unreadCountByConversationId.get(c.id) ?? 0,
          lastMessage: (() => {
            const m = lastMsg.get(c.id);
            return m
              ? {
                  id: m.id,
                  content: m.content,
                  createdAt: m.createdAt,
                  senderId: m.senderId,
                }
              : null;
          })(),
          updatedAt: c.updatedAt,
        };
      })
      .sort((a, b) => {
        if (a.type === 'self') return -1;
        if (b.type === 'self') return 1;
        return (
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
        );
      });
  }
}
