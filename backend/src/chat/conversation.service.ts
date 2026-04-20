import {
  BadRequestException,
  Logger,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Not, IsNull, Repository, type EntityManager } from 'typeorm';
import { Conversation } from './entities/conversation.entity';
import { ConversationParticipant } from './entities/conversation-participant.entity';
import { Group } from './entities/group.entity';
import { GroupMember } from './entities/group-member.entity';
import { User } from './entities/user.entity';
import { Message } from './entities/message.entity';
import { peerRestrictsViewerInDirect } from './block-status.util';
import type { DirectBlockStatus } from './block-status.util';
import {
  FriendshipService,
  type FriendshipRelation,
} from './friendship.service';

function normalizePair(
  a: string,
  b: string,
): { userAId: string; userBId: string } {
  return a < b ? { userAId: a, userBId: b } : { userAId: b, userBId: a };
}

@Injectable()
export class ConversationService implements OnModuleInit {
  private readonly logger = new Logger(ConversationService.name);
  constructor(
    @InjectRepository(Conversation)
    private readonly convoRepo: Repository<Conversation>,
    @InjectRepository(ConversationParticipant)
    private readonly partRepo: Repository<ConversationParticipant>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(Group) private readonly groupRepo: Repository<Group>,
    @InjectRepository(GroupMember)
    private readonly groupMemberRepo: Repository<GroupMember>,
    @InjectRepository(Message) private readonly msgRepo: Repository<Message>,
    private readonly friendships: FriendshipService,
  ) {
    // Отключаем шумные лог-строки backfill/read-receipts и т.п.
    this.logger.log = () => {};
    this.logger.debug = () => {};
    this.logger.verbose = () => {};
  }

  async onModuleInit(): Promise<void> {
    await this.backfillSeqIfNeeded();
    await this.backfillLastReadSeqFromLastReadAt();
  }

  /**
   * Сначала восстанавливаем `messages.seq` для старых записей.
   * Иначе unreadCount будет некорректным, т.к. он сравнивает `m.seq`.
   */
  private async backfillSeqIfNeeded(): Promise<void> {
    const rows: Array<{ cnt: string }> = await this.msgRepo.query(
      'SELECT COUNT(*)::int AS cnt FROM messages WHERE seq IS NULL',
    );
    const cnt = rows?.[0] ? Number(rows[0].cnt) : 0;
    this.logger.log(`[backfill] messages.seq null count=${cnt}`);
    if (cnt === 0) return;

    await this.msgRepo.query(`
      UPDATE messages m
      SET seq = s.rn
      FROM (
        SELECT
          m2.id AS id,
          m2."conversationId" AS "conversationId",
          ROW_NUMBER() OVER (
            PARTITION BY m2."conversationId"
            ORDER BY m2."createdAt" ASC, m2.id ASC
          ) AS rn
        FROM messages m2
        WHERE seq IS NULL
      ) s
      WHERE m.id = s.id
    `);
  }

  /**
   * Совместимость после добавления lastReadSeq:
   * если lastReadSeq пустой, но lastReadAt заполнен, восстанавливаем read-cursor по старому timestamp.
   */
  private async backfillLastReadSeqFromLastReadAt(): Promise<void> {
    // На старых БД lastReadSeq= NULL, но lastReadAt был заполнен.
    // Восстанавливаем cursor через порядок сообщений (ROW_NUMBER) без опоры на уже заполненный seq.
    const partRows: Array<{ cnt: string }> = await this.partRepo.query(
      'SELECT COUNT(*)::int AS cnt FROM conversation_participants WHERE "lastReadSeq" IS NULL AND "lastReadAt" IS NOT NULL',
    );
    const partCnt = partRows?.[0] ? Number(partRows[0].cnt) : 0;
    this.logger.log(
      `[backfill] participants lastReadSeq missing count=${partCnt}`,
    );

    await this.msgRepo.query(`
      WITH ranked AS (
        SELECT
          m.id AS "msgId",
          m."conversationId" AS "conversationId",
          m."createdAt" AS "createdAt",
          ROW_NUMBER() OVER (
            PARTITION BY m."conversationId"
            ORDER BY m."createdAt" ASC, m.id ASC
          ) AS "rn"
        FROM messages m
      )
      UPDATE conversation_participants cp
      SET "lastReadSeq" = COALESCE(sub."maxSeq", 0)
      FROM (
        SELECT
          cp2.id AS "cpId",
          MAX(r."rn") AS "maxSeq"
        FROM conversation_participants cp2
        LEFT JOIN ranked r
          ON r."conversationId" = cp2."conversationId"
          AND r."createdAt" <= cp2."lastReadAt"
        WHERE cp2."lastReadSeq" IS NULL
          AND cp2."lastReadAt" IS NOT NULL
        GROUP BY cp2.id
      ) sub
      WHERE cp.id = sub."cpId"
    `);
  }

  async ensureParticipant(
    conversationId: string,
    userId: string,
  ): Promise<void> {
    const ok = await this.partRepo.exist({ where: { conversationId, userId } });
    if (!ok) throw new ForbiddenException('Not a participant');
  }

  /** Все участники диалога — для push в персональные комнаты сокета `user:{id}`. */
  async listParticipantUserIds(conversationId: string): Promise<string[]> {
    const rows = await this.partRepo.find({
      where: { conversationId },
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }

  /** Обновляет lastReadAt текущего участника. Возвращает обновлённый lastReadAt. */
  async markAsRead(
    conversationId: string,
    userId: string,
    lastReadSeq: number,
  ): Promise<number> {
    await this.ensureParticipant(conversationId, userId);
    const part = await this.partRepo.findOne({
      where: { conversationId, userId },
    });
    if (!part) throw new NotFoundException('Participant not found');
    const prev = part.lastReadSeq;
    // Read-cursor должен быть монотонным: не уменьшаем lastReadSeq.
    // Иначе при навигации/поиске к старым сообщениям можно "откатить" статусы и
    // визуально сделать ранее прочитанные сообщения непрочитанными.
    const next = prev != null && lastReadSeq < prev ? prev : lastReadSeq;
    part.lastReadSeq = next;
    // Для совместимости оставляем lastReadAt (не используем для логики read receipts).
    const now = new Date();
    part.lastReadAt = now;
    await this.partRepo.save(part);
    this.logger.log(
      `[read] conversationId=${conversationId} userId=${userId} prevLastReadSeq=${prev ?? 'null'} nowLastReadSeq=${next} nowLastReadAt=${now.toISOString()}`,
    );
    return next;
  }

  /**
   * Сколько сообщений от других участников ещё не «дочитано» участником readerUserId
   * (та же логика, что unreadCount в списке диалогов).
   */
  async countUnreadFromOthers(
    conversationId: string,
    readerUserId: string,
  ): Promise<number> {
    const convo = await this.convoRepo.findOne({
      where: { id: conversationId },
    });
    if (!convo || convo.type === 'self') return 0;

    const row = await this.msgRepo
      .createQueryBuilder('m')
      .innerJoin(
        ConversationParticipant,
        'cp',
        'cp.conversationId = m.conversationId AND cp.userId = :userId',
        { userId: readerUserId },
      )
      .where('m.conversationId = :cid', { cid: conversationId })
      .andWhere('m.senderId <> :userId', { userId: readerUserId })
      .andWhere('(cp.lastReadSeq IS NULL OR m.seq > cp.lastReadSeq)')
      .select('COUNT(m.id)', 'cnt')
      .getRawOne<{ cnt: string }>();

    return Number.parseInt(String(row?.cnt ?? '0'), 10);
  }

  /**
   * Суммарное число непрочитанных «от других» по всем диалогам из основного списка
   * (не self, не заархивированные) — та же логика, что бейджи в `conversation:list`.
   */
  async countTotalUnreadFromOthersForUsers(
    userIds: string[],
    manager?: EntityManager,
  ): Promise<Map<string, number>> {
    const unique = [
      ...new Set(userIds.filter((id) => typeof id === 'string' && id)),
    ];
    const result = new Map<string, number>();
    for (const id of unique) result.set(id, 0);
    if (!unique.length) return result;

    const qb = manager
      ? manager.createQueryBuilder(Message, 'm')
      : this.msgRepo.createQueryBuilder('m');

    const rows = await qb
      .innerJoin(
        ConversationParticipant,
        'cp',
        'cp.conversationId = m.conversationId',
      )
      .innerJoin(Conversation, 'c', 'c.id = m.conversationId')
      .where('cp.userId IN (:...uids)', { uids: unique })
      .andWhere('c.type <> :selfType', { selfType: 'self' })
      .andWhere('cp.archivedAt IS NULL')
      .andWhere('m.senderId <> cp.userId')
      .andWhere('(cp.lastReadSeq IS NULL OR m.seq > cp.lastReadSeq)')
      .select('cp.userId', 'userId')
      .addSelect('COUNT(m.id)', 'cnt')
      .groupBy('cp.userId')
      .getRawMany<{ userId: string; cnt: string }>();

    for (const r of rows) {
      const uid = r.userId;
      if (!uid) continue;
      result.set(uid, Number.parseInt(String(r.cnt ?? '0'), 10));
    }
    return result;
  }

  /**
   * Установить/снять архив для конкретного диалога и конкретного пользователя.
   * Архив — это скрытие диалога из основного списка, сами сообщения не удаляются.
   */
  async setConversationArchived(
    conversationId: string,
    userId: string,
    archived: boolean,
  ): Promise<Date | null> {
    const convo = await this.convoRepo.findOne({
      where: { id: conversationId },
    });
    if (!convo) throw new NotFoundException('Conversation not found');
    if (convo.type === 'self')
      throw new ForbiddenException('Favorites cannot be archived');

    await this.ensureParticipant(conversationId, userId);
    const part = await this.partRepo.findOne({
      where: { conversationId, userId },
    });
    if (!part) throw new NotFoundException('Participant not found');

    part.archivedAt = archived ? new Date() : null;
    await this.partRepo.save(part);
    return part.archivedAt;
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
        lastReadSeq: null,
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
    if (existing) {
      await this.ensureDirectParticipant(existing.id, currentUserId);
      await this.ensureDirectParticipant(existing.id, other);
      return existing;
    }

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
        lastReadSeq: null,
        lastReadAt: null,
      }),
      this.partRepo.create({
        conversationId: convo.id,
        userId: other,
        lastReadSeq: null,
        lastReadAt: null,
      }),
    ]);
    return convo;
  }

  /** Id существующей лички между двумя пользователями, без создания. */
  async findDirectConversationIdBetween(
    userId: string,
    otherUserId: string,
  ): Promise<string | null> {
    const other = otherUserId?.trim();
    if (!other || other === userId) return null;
    const pair = normalizePair(userId, other);
    const row = await this.convoRepo.findOne({
      where: {
        type: 'direct',
        userAId: pair.userAId,
        userBId: pair.userBId,
      },
      select: ['id'],
    });
    return row?.id ?? null;
  }

  private async ensureDirectParticipant(
    conversationId: string,
    userId: string,
  ): Promise<void> {
    const has = await this.partRepo.exist({
      where: { conversationId, userId },
    });
    if (has) return;
    await this.partRepo.save(
      this.partRepo.create({
        conversationId,
        userId,
        lastReadSeq: null,
        lastReadAt: null,
      }),
    );
  }

  /**
   * Убрать личный диалог из списка пользователя (только снятие участия).
   * Собеседник и история не затрагиваются.
   */
  async removeSelfFromDirectConversation(
    conversationId: string,
    userId: string,
  ): Promise<void> {
    const convo = await this.convoRepo.findOne({
      where: { id: conversationId },
    });
    if (!convo) throw new NotFoundException('Conversation not found');
    if (convo.type === 'self') {
      throw new ForbiddenException('Cannot remove favorites chat');
    }
    if (convo.type === 'group') {
      throw new BadRequestException('Use group leave to exit a group');
    }
    if (convo.type !== 'direct') {
      throw new BadRequestException('Unsupported conversation type');
    }

    await this.ensureParticipant(conversationId, userId);
    await this.partRepo.delete({ conversationId, userId });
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

    let myGroupRole: 'admin' | 'member' | null = null;
    if (convo.type === 'group' && convo.groupId) {
      const gm = await this.groupMemberRepo.findOne({
        where: { groupId: convo.groupId, userId },
      });
      if (gm?.role === 'admin' || gm?.role === 'member') {
        myGroupRole = gm.role;
      }
    }

    let directCannotSend = false;
    let directBlockStatus: DirectBlockStatus | undefined;
    let friendshipWithPartner: FriendshipRelation = 'none';
    /** Маска вложений/аватара для собеседника в личке (без второго запроса в participants). */
    let partnerBlockForParticipants: DirectBlockStatus = 'none';
    if (convo.type === 'direct' && convo.userAId && convo.userBId) {
      const partnerId =
        convo.userAId === userId ? convo.userBId : convo.userAId;
      const [st, rel] = await Promise.all([
        this.friendships.getBlockStatus(userId, partnerId),
        this.friendships.getFriendshipRelation(userId, partnerId),
      ]);
      directBlockStatus = st;
      partnerBlockForParticipants = st;
      directCannotSend = peerRestrictsViewerInDirect(st);
      friendshipWithPartner = rel;
    }

    const pinnedMessage = await this.buildPinnedPreview(
      convo.id,
      convo.pinnedMessageId,
    );

    return {
      id: convo.id,
      type: convo.type,
      directCannotSend: convo.type === 'direct' ? directCannotSend : undefined,
      directBlockStatus:
        convo.type === 'direct' ? (directBlockStatus ?? 'none') : undefined,
      friendshipWithPartner:
        convo.type === 'direct' ? friendshipWithPartner : undefined,
      group: group
        ? {
            id: group.id,
            name: group.name,
            avatarUrl: group.avatarUrl,
            myRole: myGroupRole,
          }
        : null,
      participants: participants.map((p) => {
        const u = users.find((x) => x.id === p.userId);
        const blockSt =
          convo.type === 'direct' && p.userId !== userId && u != null
            ? partnerBlockForParticipants
            : 'none';
        const maskPeer = peerRestrictsViewerInDirect(blockSt);
        return {
          userId: p.userId,
          joinedAt: p.joinedAt,
          lastReadSeq: p.lastReadSeq,
          lastReadAt: p.lastReadAt,
          user: u
            ? {
                id: u.id,
                email: u.email,
                displayName: u.displayName,
                avatarUrl: maskPeer ? null : u.avatarUrl,
                username: u.username ?? null,
                lastSeenAt:
                  maskPeer || !u.lastSeenAt
                    ? null
                    : new Date(u.lastSeenAt as string | Date).toISOString(),
              }
            : null,
        };
      }),
      pinnedMessage,
      createdAt: convo.createdAt,
      updatedAt: convo.updatedAt,
    };
  }

  private async buildPinnedPreview(
    conversationId: string,
    pinnedMessageId: string | null,
  ): Promise<{
    id: string;
    content: string;
    senderId: string;
    seq: number;
  } | null> {
    if (!pinnedMessageId) return null;
    const msg = await this.msgRepo.findOne({
      where: { id: pinnedMessageId, conversationId },
      select: ['id', 'content', 'senderId', 'seq'],
    });
    if (!msg) return null;
    const text = (msg.content ?? '').replace(/\s+/g, ' ').trim();
    const preview = text.length > 120 ? `${text.slice(0, 117)}…` : text;
    return {
      id: msg.id,
      content: preview.length ? preview : '…',
      senderId: msg.senderId,
      seq: Number(msg.seq),
    };
  }

  /**
   * Закрепить сообщение в чате (или снять закреп). Участник диалога — достаточное право.
   */
  async setPinnedMessage(
    conversationId: string,
    userId: string,
    messageId: string | null,
  ): Promise<{
    pinnedMessage: {
      id: string;
      content: string;
      senderId: string;
      seq: number;
    } | null;
  }> {
    await this.ensureParticipant(conversationId, userId);
    const convo = await this.convoRepo.findOne({
      where: { id: conversationId },
    });
    if (!convo) throw new NotFoundException('Conversation not found');
    if (convo.type === 'self') {
      throw new BadRequestException('Cannot pin in this chat');
    }
    if (messageId) {
      const msg = await this.msgRepo.findOne({
        where: { id: messageId, conversationId },
      });
      if (!msg) throw new NotFoundException('Message not found');
    }
    convo.pinnedMessageId = messageId;
    await this.convoRepo.save(convo);
    const pinnedMessage = await this.buildPinnedPreview(
      conversationId,
      messageId,
    );
    return { pinnedMessage };
  }

  private async lastMessagesByConversationIds(
    conversationIds: string[],
  ): Promise<Map<string, Message>> {
    if (!conversationIds.length) return new Map();
    const ids = [...new Set(conversationIds)];
    const idRows: Array<{ id: string }> = await this.msgRepo.query(
      `
      SELECT id FROM (
        SELECT id,
          ROW_NUMBER() OVER (
            PARTITION BY "conversationId"
            ORDER BY seq DESC NULLS LAST, id DESC
          ) AS rn
        FROM messages
        WHERE "conversationId" = ANY($1::uuid[])
      ) t
      WHERE rn = 1
      `,
      [ids],
    );
    if (!idRows.length) return new Map();
    const messages = await this.msgRepo.findBy({
      id: In(idRows.map((r) => r.id)),
    });
    const map = new Map<string, Message>();
    for (const m of messages) {
      map.set(m.conversationId, m);
    }
    return map;
  }

  async listConversations(userId: string, opts?: { archived?: boolean }) {
    const archivedOnly = opts?.archived === true;
    const selfConvo = await this.getOrCreateSelf(userId);

    const parts = await this.partRepo.find({
      where: archivedOnly
        ? { userId, archivedAt: Not(IsNull()) }
        : { userId, archivedAt: IsNull() },
      order: { joinedAt: 'DESC' },
      take: 300,
    });

    const archivedAtByConversationId = new Map<string, Date | null>(
      parts.map((p) => [p.conversationId, p.archivedAt ?? null]),
    );
    const lastReadSeqByConversationId = new Map<string, string | null>(
      parts.map((p) => [
        p.conversationId,
        p.lastReadSeq != null ? String(p.lastReadSeq) : null,
      ]),
    );
    // Для self-конверсей мы не используем unread, поэтому lastReadAt можно считать null.
    lastReadSeqByConversationId.set(selfConvo.id, null);

    const ids = archivedOnly
      ? [
          ...new Set(
            parts
              .map((p) => p.conversationId)
              .filter((id) => id !== selfConvo.id),
          ),
        ]
      : [...new Set([selfConvo.id, ...parts.map((p) => p.conversationId)])];

    // Пустой список id (типично: архив без чатов) — дальше QueryBuilder даёт INVALID SQL для IN ().
    if (ids.length === 0) {
      return [];
    }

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

    const [
      myGroupMemberships,
      groupMemberCountRows,
      others,
      groups,
      lastMsg,
      unreadRows,
    ] = await Promise.all([
      groupIds.length
        ? this.groupMemberRepo.find({
            where: { groupId: In(groupIds), userId },
            select: { groupId: true, role: true },
          })
        : Promise.resolve([] as { groupId: string; role: string }[]),
      groupIds.length
        ? this.groupMemberRepo
            .createQueryBuilder('gm')
            .select('gm.groupId', 'groupId')
            .addSelect('COUNT(gm.userId)', 'cnt')
            .where('gm.groupId IN (:...ids)', { ids: groupIds })
            .groupBy('gm.groupId')
            .getRawMany<{ groupId: string; cnt: string }>()
        : Promise.resolve([] as { groupId: string; cnt: string }[]),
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
        .andWhere('(cp.lastReadSeq IS NULL OR m.seq > cp.lastReadSeq)')
        .select('m.conversationId', 'conversationId')
        .addSelect('COUNT(m.id)', 'unreadCount')
        .groupBy('m.conversationId')
        .getRawMany<{ conversationId: string; unreadCount: string }>(),
    ]);
    const myGroupRoleById = new Map(
      myGroupMemberships.map((m) => [
        m.groupId,
        m.role === 'admin' || m.role === 'member' ? m.role : null,
      ]),
    );
    const memberCountByGroupId = new Map(
      groupMemberCountRows.map((r) => [
        r.groupId,
        Number.parseInt(String(r.cnt), 10),
      ]),
    );
    const otherById = new Map(others.map((u) => [u.id, u]));
    const groupById = new Map(groups.map((g) => [g.id, g]));
    const unreadCountByConversationId = new Map(
      unreadRows.map((r) => [
        r.conversationId,
        Number.parseInt(String(r.unreadCount), 10),
      ]),
    );

    const uniqueDirectPeers = [...new Set(directOtherIds)];
    const directBlockStatusByPeerId = new Map<string, DirectBlockStatus>();
    await Promise.all(
      uniqueDirectPeers.map(async (oid) => {
        const st = await this.friendships.getBlockStatus(userId, oid);
        directBlockStatusByPeerId.set(oid, st);
      }),
    );

    return convos
      .map((c) => {
        const m = lastMsg.get(c.id);
        const derivedUpdatedAt = m?.createdAt ?? c.updatedAt;

        if (c.type === 'self') {
          return {
            id: c.id,
            type: c.type,
            title: 'Избранное',
            avatarUrl: null,
            myLastReadSeq: null,
            myArchivedAt: null,
            lastMessage: m
              ? {
                  id: m.id,
                  content: m.content,
                  createdAt: m.createdAt,
                  senderId: m.senderId,
                  ...(m.attachments?.length
                    ? { attachments: m.attachments }
                    : {}),
                }
              : null,
            unreadCount: 0,
            // Важно: сортируем список диалогов по времени последнего сообщения.
            updatedAt: derivedUpdatedAt,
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
          const directBlockStatus = otherId
            ? (directBlockStatusByPeerId.get(otherId) ?? 'none')
            : 'none';
          const hideAvatar =
            !!otherId && peerRestrictsViewerInDirect(directBlockStatus);
          return {
            id: c.id,
            type: c.type,
            title: u?.displayName ?? 'Диалог',
            avatarUrl: hideAvatar ? null : (u?.avatarUrl ?? null),
            otherUserId: otherId,
            directBlockStatus,
            myLastReadSeq:
              lastReadSeqByConversationId.get(c.id) != null
                ? Number(lastReadSeqByConversationId.get(c.id))
                : null,
            myArchivedAt: archivedAtByConversationId.get(c.id) ?? null,
            unreadCount: unreadCountByConversationId.get(c.id) ?? 0,
            lastMessage: m
              ? {
                  id: m.id,
                  content: m.content,
                  createdAt: m.createdAt,
                  senderId: m.senderId,
                  ...(m.attachments?.length
                    ? { attachments: m.attachments }
                    : {}),
                }
              : null,
            // Важно: сортируем список диалогов по времени последнего сообщения.
            updatedAt: derivedUpdatedAt,
          };
        }

        // group
        const g = c.groupId ? groupById.get(c.groupId) : null;
        const gid = c.groupId;
        return {
          id: c.id,
          type: c.type,
          title: g?.name ?? 'Группа',
          avatarUrl: g?.avatarUrl ?? null,
          groupId: c.groupId,
          myGroupRole: gid != null ? (myGroupRoleById.get(gid) ?? null) : null,
          groupMemberCount:
            gid != null ? (memberCountByGroupId.get(gid) ?? 0) : 0,
          myLastReadSeq:
            lastReadSeqByConversationId.get(c.id) != null
              ? Number(lastReadSeqByConversationId.get(c.id))
              : null,
          myArchivedAt: archivedAtByConversationId.get(c.id) ?? null,
          unreadCount: unreadCountByConversationId.get(c.id) ?? 0,
          lastMessage: m
            ? {
                id: m.id,
                content: m.content,
                createdAt: m.createdAt,
                senderId: m.senderId,
                ...(m.attachments?.length
                  ? { attachments: m.attachments }
                  : {}),
              }
            : null,
          // Важно: сортируем список диалогов по времени последнего сообщения.
          updatedAt: derivedUpdatedAt,
        };
      })
      .sort(
        (a, b) =>
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
      );
  }
}
