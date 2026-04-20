import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { Brackets, In, Repository } from 'typeorm';
import { Message } from './entities/message.entity';
import { MessageReaction } from './entities/message-reaction.entity';
import { SavedMessage } from './entities/saved-message.entity';
import { ConversationParticipant } from './entities/conversation-participant.entity';
import {
  Conversation,
  type ConversationType,
} from './entities/conversation.entity';
import { StorageService } from '../media/storage.service';
import { peerRestrictsViewerInDirect } from './block-status.util';
import { FriendshipService } from './friendship.service';
import { UserService } from './user.service';
import { ConversationService } from './conversation.service';
import { PushService } from '../push/push.service';

export type MessageAttachment = {
  type: 'image' | 'video' | 'voice';
  key: string;
  url?: string;
  durationMs?: number;
};

export type MessageForwardedFromPublic = {
  messageId: string;
  senderId: string;
  senderDisplayName: string;
};

/** Агрегированные реакции на сообщение (emoji → кто поставил). */
export type MessageReactionGroup = {
  emoji: string;
  userIds: string[];
  count: number;
};

function normalizeReactionEmoji(raw: string): string {
  const s = (raw ?? '').trim();
  if (!s || s.length > 32) {
    throw new BadRequestException('invalid reaction');
  }
  return s;
}

@Injectable()
export class MessageService implements OnModuleInit {
  private readonly log = new Logger(MessageService.name);

  constructor(
    @InjectRepository(Message) private readonly msgRepo: Repository<Message>,
    @InjectRepository(MessageReaction)
    private readonly reactionRepo: Repository<MessageReaction>,
    @InjectRepository(SavedMessage)
    private readonly savedMsgRepo: Repository<SavedMessage>,
    @InjectRepository(ConversationParticipant)
    private readonly partRepo: Repository<ConversationParticipant>,
    @InjectRepository(Conversation)
    private readonly convoRepo: Repository<Conversation>,
    private readonly storage: StorageService,
    private readonly friendships: FriendshipService,
    private readonly users: UserService,
    private readonly conversations: ConversationService,
    private readonly push: PushService,
  ) {}

  private seqBackfilled = false;

  async onModuleInit(): Promise<void> {
    await this.backfillSeqIfNeeded();
  }

  private async backfillSeqIfNeeded(): Promise<void> {
    if (this.seqBackfilled) return;
    this.seqBackfilled = true;

    const rows: Array<{ cnt: string }> = await this.msgRepo.query(
      'SELECT COUNT(*)::int AS cnt FROM messages WHERE seq IS NULL',
    );
    const cnt = rows?.[0] ? Number(rows[0].cnt) : 0;
    if (cnt === 0) return;

    // Один раз проставляем seq по createdAt внутри conversationId.
    // Это важно для read-cursor логики в dev/локалхосте.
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

  private async ensureParticipant(
    conversationId: string,
    userId: string,
  ): Promise<void> {
    const ok = await this.partRepo.exist({ where: { conversationId, userId } });
    if (!ok) throw new NotFoundException('Conversation not found');
  }

  /** Публичный батч для gateway (вокруг якоря и т.п.). */
  async getReactionGroupsForMessages(
    messageIds: string[],
  ): Promise<Map<string, MessageReactionGroup[]>> {
    return this.reactionGroupsByMessageIds(messageIds);
  }

  private async reactionGroupsByMessageIds(
    messageIds: string[],
  ): Promise<Map<string, MessageReactionGroup[]>> {
    const out = new Map<string, MessageReactionGroup[]>();
    if (!messageIds.length) return out;
    const unique = [...new Set(messageIds)];
    const rows = await this.reactionRepo.find({
      where: { messageId: In(unique) },
      order: { createdAt: 'ASC' },
    });
    const byMsg = new Map<string, MessageReaction[]>();
    for (const r of rows) {
      if (!byMsg.has(r.messageId)) byMsg.set(r.messageId, []);
      byMsg.get(r.messageId)!.push(r);
    }
    for (const [mid, list] of byMsg) {
      const byEmoji = new Map<string, string[]>();
      for (const r of list) {
        if (!byEmoji.has(r.emoji)) byEmoji.set(r.emoji, []);
        byEmoji.get(r.emoji)!.push(r.userId);
      }
      out.set(
        mid,
        [...byEmoji.entries()].map(([em, userIds]) => ({
          emoji: em,
          userIds,
          count: userIds.length,
        })),
      );
    }
    return out;
  }

  async toggleMessageReaction(
    conversationId: string,
    userId: string,
    messageId: string,
    emoji: string,
  ): Promise<MessageReactionGroup[]> {
    await this.requireConversationAsParticipant(conversationId, userId);
    const norm = normalizeReactionEmoji(emoji);
    const msg = await this.msgRepo.findOne({
      where: { id: messageId, conversationId },
    });
    if (!msg) throw new NotFoundException('Message not found');

    const existing = await this.reactionRepo.findOne({
      where: { messageId, userId },
    });
    if (existing) {
      if (existing.emoji === norm) {
        await this.reactionRepo.remove(existing);
      } else {
        existing.emoji = norm;
        await this.reactionRepo.save(existing);
      }
    } else {
      await this.reactionRepo.save(
        this.reactionRepo.create({ messageId, userId, emoji: norm }),
      );
    }
    const map = await this.reactionGroupsByMessageIds([messageId]);
    return map.get(messageId) ?? [];
  }

  private async loadConversation(
    conversationId: string,
  ): Promise<Conversation | null> {
    return this.convoRepo.findOne({ where: { id: conversationId } });
  }

  /** Один round-trip: диалог существует и userId — участник. */
  private async requireConversationAsParticipant(
    conversationId: string,
    userId: string,
  ): Promise<Conversation> {
    const convo = await this.convoRepo
      .createQueryBuilder('c')
      .innerJoin(
        ConversationParticipant,
        'p',
        'p."conversationId" = c.id AND p."userId" = :userId',
        { userId },
      )
      .where('c.id = :conversationId', { conversationId })
      .getOne();
    if (!convo) throw new NotFoundException('Conversation not found');
    return convo;
  }

  /**
   * Один round-trip для отправки сообщения: участник + диалог + следующий seq
   * (подзапрос вместо отдельного SELECT MAX — меньше latency к удалённой БД).
   */
  private async requireConversationAndNextSeq(
    conversationId: string,
    userId: string,
  ): Promise<{ convo: Conversation; nextSeq: number }> {
    type Row = {
      id: string;
      type: ConversationType;
      userAId: string | null;
      userBId: string | null;
      groupId: string | null;
      pinnedMessageId: string | null;
      createdAt: Date;
      updatedAt: Date;
      nextSeq: string | number;
    };
    const rows: Row[] = await this.convoRepo.query(
      `
      SELECT
        c.id,
        c.type,
        c."userAId",
        c."userBId",
        c."groupId",
        c."pinnedMessageId",
        c."createdAt",
        c."updatedAt",
        (SELECT COALESCE(MAX(m.seq), 0) + 1 FROM messages m WHERE m."conversationId" = c.id) AS "nextSeq"
      FROM conversations c
      INNER JOIN conversation_participants p
        ON p."conversationId" = c.id AND p."userId" = $2
      WHERE c.id = $1
      LIMIT 1
      `,
      [conversationId, userId],
    );
    const row = rows?.[0];
    if (!row) throw new NotFoundException('Conversation not found');
    const convo = this.convoRepo.create({
      id: row.id,
      type: row.type,
      userAId: row.userAId,
      userBId: row.userBId,
      groupId: row.groupId,
      pinnedMessageId: row.pinnedMessageId ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
    const nextSeq = Number(row.nextSeq);
    if (!Number.isFinite(nextSeq) || nextSeq < 1) {
      throw new BadRequestException('invalid seq');
    }
    return { convo, nextSeq };
  }

  /** В личке не показываем вложения сообщений того, кто вас заблокировал. */
  private async resolveAttachmentsForViewer(
    viewerId: string,
    conversationId: string,
    senderId: string,
    raw: Message['attachments'],
    /** Если уже загрузили диалог (например в sendMessage) — не дублировать SELECT. */
    preloadedConvo?: Conversation,
  ): Promise<MessageAttachment[]> {
    const convo =
      preloadedConvo !== undefined
        ? preloadedConvo
        : await this.loadConversation(conversationId);
    if (convo?.type === 'direct' && senderId !== viewerId) {
      const st = await this.friendships.getBlockStatus(viewerId, senderId);
      if (peerRestrictsViewerInDirect(st)) {
        return [];
      }
    }
    return this.resolveAttachmentUrls(raw);
  }

  /** Для direct: скрывать вложения от отправителя, если он заблокировал viewer (кэш по senderId). */
  private directHidesPeerAttachments(
    convo: Conversation | null,
    viewerId: string,
    senderId: string,
    hideBySender: Map<string, boolean>,
  ): boolean {
    if (convo?.type !== 'direct' || senderId === viewerId) return false;
    return hideBySender.get(senderId) ?? false;
  }

  private async buildDirectBlockAttachmentHideMap(
    viewerId: string,
    convo: Conversation | null,
    senderIds: Iterable<string>,
  ): Promise<Map<string, boolean>> {
    const hide = new Map<string, boolean>();
    if (convo?.type !== 'direct') return hide;
    const others = [...new Set(senderIds)].filter((s) => s !== viewerId);
    await Promise.all(
      others.map(async (senderId) => {
        const st = await this.friendships.getBlockStatus(viewerId, senderId);
        hide.set(senderId, peerRestrictsViewerInDirect(st));
      }),
    );
    return hide;
  }

  /** Параллельные presign/getUrl с ограничением одновременных запросов к хранилищу. */
  private async prefetchUrlsForKeys(
    keys: string[],
  ): Promise<Map<string, string>> {
    const unique = [...new Set(keys.filter(Boolean))];
    if (!unique.length) return new Map();
    const concurrency = 16;
    const out = new Map<string, string>();
    let cursor = 0;
    const worker = async (): Promise<void> => {
      while (true) {
        const i = cursor++;
        if (i >= unique.length) return;
        const key = unique[i];
        const url = await this.storage.getUrl(key);
        if (url) out.set(key, url);
      }
    };
    const n = Math.min(concurrency, unique.length);
    await Promise.all(Array.from({ length: n }, () => worker()));
    return out;
  }

  private mapAttachmentsWithUrlMap(
    raw: Message['attachments'],
    urlByKey: Map<string, string>,
  ): MessageAttachment[] {
    if (!raw?.length) return [];
    return raw.map((a) => ({
      type: a.type,
      key: a.key,
      durationMs: a.durationMs,
      ...(urlByKey.has(a.key) ? { url: urlByKey.get(a.key)! } : {}),
    }));
  }

  private forwardedFromPublic(
    m: Message,
  ): MessageForwardedFromPublic | undefined {
    if (!m.forwardedFromMessageId || !m.forwardedFromSenderId) return undefined;
    return {
      messageId: m.forwardedFromMessageId,
      senderId: m.forwardedFromSenderId,
      senderDisplayName: (m.forwardedFromSenderName ?? '').trim() || '…',
    };
  }

  private async resolveSenderDisplayName(senderId: string): Promise<string> {
    const u = await this.users.findById(senderId);
    return (
      u?.displayName?.trim() || (u?.username ? `@${u.username}` : '') || 'User'
    );
  }

  /** Карта цитат replyTo по id (один запрос с IN вместо OR по id). */
  private async fetchReplySnapshotMap(
    replyToIds: string[],
  ): Promise<Map<string, { id: string; content: string; senderId: string }>> {
    const replyMap = new Map<
      string,
      { id: string; content: string; senderId: string }
    >();
    if (!replyToIds.length) return replyMap;
    const replyMsgs = await this.msgRepo.find({
      where: { id: In(replyToIds) },
      select: ['id', 'content', 'senderId'],
    });
    for (const r of replyMsgs) {
      replyMap.set(r.id, {
        id: r.id,
        content: r.content,
        senderId: r.senderId,
      });
    }
    return replyMap;
  }

  /**
   * Одна загрузка диалога + параллельные block-status и getUrl по уникальным ключам.
   * `preloadedConvo` — если уже загрузили conversations (см. listMessages), второй запрос к БД не делаем.
   */
  private async resolveAttachmentsForMessagesBatch(
    viewerId: string,
    conversationId: string,
    rows: Message[],
    preloadedConvo?: Conversation | null,
  ): Promise<MessageAttachment[][]> {
    const convo =
      preloadedConvo !== undefined
        ? preloadedConvo
        : await this.loadConversation(conversationId);
    const hideMap = await this.buildDirectBlockAttachmentHideMap(
      viewerId,
      convo,
      rows.map((r) => r.senderId),
    );
    const keys: string[] = [];
    for (const m of rows) {
      if (this.directHidesPeerAttachments(convo, viewerId, m.senderId, hideMap))
        continue;
      for (const a of m.attachments ?? []) keys.push(a.key);
    }
    const urlByKey = await this.prefetchUrlsForKeys(keys);
    return rows.map((m) => {
      if (
        this.directHidesPeerAttachments(convo, viewerId, m.senderId, hideMap)
      ) {
        return [];
      }
      return this.mapAttachmentsWithUrlMap(m.attachments, urlByKey);
    });
  }

  async listMessages(params: {
    conversationId: string;
    userId: string;
    beforeId?: string;
    limit?: number;
  }) {
    const { conversationId, userId } = params;
    const convo = await this.requireConversationAsParticipant(
      conversationId,
      userId,
    );

    const limit = Math.max(1, Math.min(100, params.limit ?? 50));
    const qb = this.msgRepo
      .createQueryBuilder('m')
      .where('m.conversationId = :conversationId', { conversationId })
      .orderBy('m.seq', 'DESC')
      .addOrderBy('m.id', 'DESC')
      .take(limit);

    if (params.beforeId) {
      qb.andWhere(
        new Brackets((w) => {
          w.where(
            `(
              (SELECT COUNT(*)::int FROM messages anchor WHERE anchor.id = :beforeMsgId AND anchor."conversationId" = :conversationId) = 0
            ) OR (
              m.seq < (SELECT anchor.seq FROM messages anchor WHERE anchor.id = :beforeMsgId AND anchor."conversationId" = :conversationId LIMIT 1)
              OR (
                m.seq = (SELECT anchor.seq FROM messages anchor WHERE anchor.id = :beforeMsgId AND anchor."conversationId" = :conversationId LIMIT 1)
                AND m.id < :beforeMsgId
              )
            )`,
          );
        }),
      );
      qb.setParameter('beforeMsgId', params.beforeId);
    }

    const rows = await qb.getMany();
    const replyToIds = [
      ...new Set(rows.map((m) => m.replyToId).filter(Boolean)),
    ] as string[];

    const [replyMap, attachmentsByRow] = await Promise.all([
      this.fetchReplySnapshotMap(replyToIds),
      this.resolveAttachmentsForMessagesBatch(
        userId,
        conversationId,
        rows,
        convo,
      ),
    ]);

    const reactionMap = await this.reactionGroupsByMessageIds(
      rows.map((r) => r.id),
    );

    const result: Array<{
      id: string;
      conversationId: string;
      senderId: string;
      content: string;
      attachments: MessageAttachment[];
      createdAt: Date;
      editedAt: Date | null;
      seq: number;
      replyToId?: string | null;
      replyTo?: { id: string; content: string; senderId: string };
      forwardedFrom?: MessageForwardedFromPublic;
      reactions: MessageReactionGroup[];
    }> = [];
    for (let i = 0; i < rows.length; i++) {
      const m = rows[i];
      const replyTo = m.replyToId ? replyMap.get(m.replyToId) : undefined;
      result.push({
        id: m.id,
        conversationId: m.conversationId,
        senderId: m.senderId,
        content: m.content,
        attachments: attachmentsByRow[i] ?? [],
        createdAt: m.createdAt,
        editedAt: m.editedAt ?? null,
        seq: m.seq,
        replyToId: m.replyToId ?? undefined,
        replyTo: replyTo ?? undefined,
        forwardedFrom: this.forwardedFromPublic(m),
        reactions: reactionMap.get(m.id) ?? [],
      });
    }
    return result;
  }

  async listMessagesAfter(params: {
    conversationId: string;
    userId: string;
    afterId?: string;
    limit?: number;
  }) {
    const { conversationId, userId } = params;
    const convo = await this.requireConversationAsParticipant(
      conversationId,
      userId,
    );

    const limit = Math.max(1, Math.min(100, params.limit ?? 50));
    const qb = this.msgRepo
      .createQueryBuilder('m')
      .where('m.conversationId = :conversationId', { conversationId })
      .orderBy('m.seq', 'ASC')
      .addOrderBy('m.id', 'ASC')
      .take(limit);

    if (params.afterId) {
      qb.andWhere(
        new Brackets((w) => {
          w.where(
            `(
              (SELECT COUNT(*)::int FROM messages anchor WHERE anchor.id = :afterMsgId AND anchor."conversationId" = :conversationId) = 0
            ) OR (
              m.seq > (SELECT anchor.seq FROM messages anchor WHERE anchor.id = :afterMsgId AND anchor."conversationId" = :conversationId LIMIT 1)
              OR (
                m.seq = (SELECT anchor.seq FROM messages anchor WHERE anchor.id = :afterMsgId AND anchor."conversationId" = :conversationId LIMIT 1)
                AND m.id > :afterMsgId
              )
            )`,
          );
        }),
      );
      qb.setParameter('afterMsgId', params.afterId);
    }

    const rows = await qb.getMany();
    const replyToIds = [
      ...new Set(rows.map((m) => m.replyToId).filter(Boolean)),
    ] as string[];

    const [replyMap, attachmentsByRow] = await Promise.all([
      this.fetchReplySnapshotMap(replyToIds),
      this.resolveAttachmentsForMessagesBatch(
        userId,
        conversationId,
        rows,
        convo,
      ),
    ]);

    const reactionMap = await this.reactionGroupsByMessageIds(
      rows.map((r) => r.id),
    );

    const result: Array<{
      id: string;
      conversationId: string;
      senderId: string;
      content: string;
      attachments: MessageAttachment[];
      createdAt: Date;
      editedAt: Date | null;
      seq: number;
      replyToId?: string | null;
      replyTo?: { id: string; content: string; senderId: string };
      forwardedFrom?: MessageForwardedFromPublic;
      reactions: MessageReactionGroup[];
    }> = [];

    for (let i = 0; i < rows.length; i++) {
      const m = rows[i];
      const replyTo = m.replyToId ? replyMap.get(m.replyToId) : undefined;
      result.push({
        id: m.id,
        conversationId: m.conversationId,
        senderId: m.senderId,
        content: m.content,
        attachments: attachmentsByRow[i] ?? [],
        createdAt: m.createdAt,
        editedAt: m.editedAt ?? null,
        seq: m.seq,
        replyToId: m.replyToId ?? undefined,
        replyTo: replyTo ?? undefined,
        forwardedFrom: this.forwardedFromPublic(m),
        reactions: reactionMap.get(m.id) ?? [],
      });
    }

    return result;
  }

  private async resolveAttachmentUrls(
    attachments: Message['attachments'],
  ): Promise<MessageAttachment[]> {
    if (!attachments?.length) return [];
    const urls = await Promise.all(
      attachments.map((a) => this.storage.getUrl(a.key)),
    );
    return attachments.map((a, i) => ({
      type: a.type,
      key: a.key,
      durationMs: a.durationMs,
      ...(urls[i] ? { url: urls[i] } : {}),
    }));
  }

  async searchMessages(params: {
    conversationId: string;
    userId: string;
    query: string;
    limit?: number;
  }): Promise<
    {
      id: string;
      conversationId: string;
      senderId: string;
      content: string;
      createdAt: Date;
      editedAt: Date | null;
      seq: number;
      forwardedFrom?: MessageForwardedFromPublic;
    }[]
  > {
    const { conversationId, userId, query } = params;
    await this.ensureParticipant(conversationId, userId);
    const term = query.trim();
    if (!term) return [];

    const qb = this.msgRepo
      .createQueryBuilder('m')
      .where('m.conversationId = :conversationId', { conversationId })
      .andWhere('m.content ILIKE :q', { q: `%${term}%` })
      .orderBy('m.seq', 'ASC')
      .addOrderBy('m.id', 'ASC')
      .take(Math.max(1, Math.min(50, params.limit ?? 20)));

    const rows = await qb.getMany();
    return rows.map((m) => ({
      id: m.id,
      conversationId: m.conversationId,
      senderId: m.senderId,
      content: m.content,
      createdAt: m.createdAt,
      editedAt: m.editedAt ?? null,
      seq: m.seq,
      forwardedFrom: this.forwardedFromPublic(m),
    }));
  }

  /** Поиск по тексту сообщений во всех диалогах, где пользователь — участник. */
  async searchMessagesGlobal(params: {
    userId: string;
    query: string;
    limit?: number;
  }): Promise<
    {
      id: string;
      conversationId: string;
      senderId: string;
      content: string;
      createdAt: Date;
      editedAt: Date | null;
      seq: number;
      forwardedFrom?: MessageForwardedFromPublic;
    }[]
  > {
    const { userId, query } = params;
    const term = query.trim();
    if (!term) return [];

    const limit = Math.max(1, Math.min(50, params.limit ?? 20));

    const rows = await this.msgRepo
      .createQueryBuilder('m')
      .innerJoin(
        ConversationParticipant,
        'p',
        'p.conversationId = m.conversationId AND p.userId = :userId',
        { userId },
      )
      .where('m.content ILIKE :q', { q: `%${term}%` })
      .orderBy('m.createdAt', 'DESC')
      .addOrderBy('m.id', 'DESC')
      .take(limit)
      .getMany();

    return rows.map((m) => ({
      id: m.id,
      conversationId: m.conversationId,
      senderId: m.senderId,
      content: m.content,
      createdAt: m.createdAt,
      editedAt: m.editedAt ?? null,
      seq: m.seq,
      forwardedFrom: this.forwardedFromPublic(m),
    }));
  }

  async listMessagesAround(params: {
    conversationId: string;
    userId: string;
    messageId: string;
    beforeLimit?: number;
    afterLimit?: number;
  }): Promise<{
    anchor: Message;
    before: Message[];
    after: Message[];
  }> {
    const { conversationId, userId, messageId } = params;
    await this.ensureParticipant(conversationId, userId);

    const center = await this.msgRepo.findOne({
      where: { id: messageId, conversationId },
    });
    if (!center) throw new NotFoundException('Message not found');

    const beforeQb = this.msgRepo
      .createQueryBuilder('m')
      .where('m.conversationId = :conversationId', { conversationId })
      .andWhere(
        new Brackets((w) => {
          w.where('m.seq < :cSeq', { cSeq: center.seq }).orWhere(
            'm.seq = :cSeq AND m.id < :cId',
            {
              cSeq: center.seq,
              cId: center.id,
            },
          );
        }),
      )
      .orderBy('m.seq', 'DESC')
      .addOrderBy('m.id', 'DESC')
      .take(Math.max(0, Math.min(100, params.beforeLimit ?? 25)));

    const afterQb = this.msgRepo
      .createQueryBuilder('m')
      .where('m.conversationId = :conversationId', { conversationId })
      .andWhere(
        new Brackets((w) => {
          w.where('m.seq > :cSeq', { cSeq: center.seq }).orWhere(
            'm.seq = :cSeq AND m.id > :cId',
            {
              cSeq: center.seq,
              cId: center.id,
            },
          );
        }),
      )
      .orderBy('m.seq', 'ASC')
      .addOrderBy('m.id', 'ASC')
      .take(Math.max(0, Math.min(100, params.afterLimit ?? 25)));

    const [beforeRowsDesc, afterRows] = await Promise.all([
      beforeQb.getMany(),
      afterQb.getMany(),
    ]);
    const beforeRows = beforeRowsDesc.slice().reverse();

    return {
      anchor: center,
      before: beforeRows,
      after: afterRows,
    };
  }

  async sendMessage(
    conversationId: string,
    userId: string,
    content: string,
    attachments?: MessageAttachment[],
    replyToId?: string | null,
    forwardFrom?: { messageId: string; sourceConversationId?: string } | null,
  ) {
    const { convo, nextSeq } = await this.requireConversationAndNextSeq(
      conversationId,
      userId,
    );

    let text: string;
    let attachmentRows: Array<{
      type: 'image' | 'video' | 'voice';
      key: string;
      durationMs?: number;
    }>;
    let replyTo: { id: string; content: string; senderId: string } | undefined;
    let forwardedFromMessageId: string | null = null;
    let forwardedFromSenderId: string | null = null;
    let forwardedFromSenderName: string | null = null;

    if (forwardFrom?.messageId) {
      const sourceConvId =
        forwardFrom.sourceConversationId?.trim() || conversationId;
      await this.ensureParticipant(sourceConvId, userId);
      const source = await this.msgRepo.findOne({
        where: { id: forwardFrom.messageId, conversationId: sourceConvId },
      });
      if (!source) {
        throw new BadRequestException('forward: message not found');
      }
      text = (source.content ?? '').trim();
      attachmentRows = (source.attachments ?? []).map((a) => ({
        type: a.type,
        key: a.key,
        ...(a.durationMs != null ? { durationMs: a.durationMs } : {}),
      }));
      if (!text && !attachmentRows.length) {
        throw new BadRequestException('forward: empty message');
      }
      if (text.length > 5000) throw new BadRequestException('content too long');
      if (attachmentRows.length > 10) {
        throw new BadRequestException('max 10 attachments per message');
      }
      await this.friendships.assertCanSendDirectMessage(userId, convo);
      forwardedFromMessageId = source.id;
      forwardedFromSenderId = source.senderId;
      forwardedFromSenderName = await this.resolveSenderDisplayName(
        source.senderId,
      );
    } else {
      text = (content ?? '').trim();
      const hasAttachments =
        Array.isArray(attachments) && attachments.length > 0;
      if (!text && !hasAttachments) {
        throw new BadRequestException('content or attachments required');
      }
      if (text.length > 5000) throw new BadRequestException('content too long');
      if (hasAttachments && attachments.length > 10) {
        throw new BadRequestException('max 10 attachments per message');
      }

      const [, replyMsg] = await Promise.all([
        this.friendships.assertCanSendDirectMessage(userId, convo),
        replyToId
          ? this.msgRepo.findOne({
              where: { id: replyToId, conversationId },
              select: ['id', 'content', 'senderId'],
            })
          : Promise.resolve(null),
      ]);

      if (replyToId) {
        if (!replyMsg)
          throw new BadRequestException('replyToId: message not found');
        replyTo = {
          id: replyMsg.id,
          content: replyMsg.content,
          senderId: replyMsg.senderId,
        };
      }

      attachmentRows = hasAttachments
        ? attachments.map((a) => ({
            type: a.type,
            key: a.key,
            durationMs: a.durationMs,
          }))
        : [];
    }

    const hasAttachmentsForPush = attachmentRows.length > 0;
    const effectiveReplyToId = forwardFrom?.messageId
      ? null
      : (replyToId ?? null);

    const participantRows = await this.partRepo.find({
      where: { conversationId },
      select: ['userId'],
    });
    const pushRecipientIds = participantRows
      .map((p) => p.userId)
      .filter((id) => id !== userId);

    const { msg, badgeByUserId } = await this.msgRepo.manager.transaction(
      async (em) => {
        const insertResult = await em
          .createQueryBuilder()
          .insert()
          .into(Message)
          .values({
            id: randomUUID(),
            conversationId,
            senderId: userId,
            content: text || '',
            seq: nextSeq,
            attachments: attachmentRows,
            replyToId: effectiveReplyToId,
            forwardedFromMessageId,
            forwardedFromSenderId,
            forwardedFromSenderName,
          })
          .returning([
            'id',
            'conversationId',
            'senderId',
            'content',
            'seq',
            'attachments',
            'replyToId',
            'createdAt',
            'editedAt',
            'forwardedFromMessageId',
            'forwardedFromSenderId',
            'forwardedFromSenderName',
          ])
          .execute();

        const row = insertResult.generatedMaps[0] as Message | undefined;
        if (!row?.id) {
          throw new InternalServerErrorException('message insert failed');
        }

        let badges: Map<string, number> = new Map();
        if (pushRecipientIds.length) {
          badges = await this.conversations.countTotalUnreadFromOthersForUsers(
            pushRecipientIds,
            em,
          );
        }

        return { msg: row, badgeByUserId: badges };
      },
    );

    if (typeof msg.seq === 'string') msg.seq = Number(msg.seq);

    const resolvedAttachments = await this.resolveAttachmentsForViewer(
      userId,
      conversationId,
      msg.senderId,
      msg.attachments ?? [],
      convo,
    );

    if (pushRecipientIds.length) {
      void this.sendPushForNewMessage({
        conversationId,
        senderId: userId,
        text: text || '',
        hasAttachments: hasAttachmentsForPush,
        messageId: msg.id,
        badgeByUserId,
      }).catch((err) =>
        this.log.warn(
          `push notify: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
    }

    const forwardedFrom =
      forwardedFromMessageId && forwardedFromSenderId
        ? {
            messageId: forwardedFromMessageId,
            senderId: forwardedFromSenderId,
            senderDisplayName: (forwardedFromSenderName ?? '').trim() || '…',
          }
        : undefined;

    return {
      id: msg.id,
      conversationId: msg.conversationId,
      senderId: msg.senderId,
      content: msg.content,
      attachments: resolvedAttachments,
      createdAt: msg.createdAt,
      editedAt: msg.editedAt ?? null,
      seq: msg.seq,
      replyToId: msg.replyToId ?? undefined,
      replyTo: replyTo ?? undefined,
      forwardedFrom,
      reactions: [] as MessageReactionGroup[],
    };
  }

  private async sendPushForNewMessage(params: {
    conversationId: string;
    senderId: string;
    text: string;
    hasAttachments: boolean;
    messageId: string;
    badgeByUserId: Map<string, number>;
  }): Promise<void> {
    const {
      conversationId,
      senderId,
      text,
      hasAttachments,
      messageId,
      badgeByUserId,
    } = params;
    const parts = await this.partRepo.find({
      where: { conversationId },
      select: ['userId'],
    });
    const recipientIds = parts
      .map((p) => p.userId)
      .filter((id) => id !== senderId);
    if (!recipientIds.length) return;

    const sender = await this.users.findById(senderId);
    const title =
      sender?.displayName?.trim() ||
      (sender?.username ? `@${sender.username}` : null) ||
      'Dialogium';
    let body = '';
    if (text) {
      body = text.length > 160 ? `${text.slice(0, 157)}...` : text;
    } else if (hasAttachments) {
      body = 'Медиа';
    } else {
      body = 'Новое сообщение';
    }

    await this.push.notifyNewMessage({
      recipientUserIds: recipientIds,
      title,
      body,
      conversationId,
      messageId,
      badgeByUserId,
      senderAvatarUrl: sender?.avatarUrl ?? null,
    });
  }

  /**
   * Удалить сообщения. Только автор (senderId === userId) может удалять.
   * Удаляет записи из БД и файлы вложений из хранилища.
   * Возвращает список удалённых id.
   */
  async deleteMessages(
    conversationId: string,
    userId: string,
    messageIds: string[],
  ): Promise<{ deletedIds: string[]; pinCleared: boolean }> {
    if (!messageIds?.length) return { deletedIds: [], pinCleared: false };
    await this.ensureParticipant(conversationId, userId);

    const messages = await this.msgRepo.find({
      where: messageIds.map((id) => ({ id, conversationId, senderId: userId })),
    });
    const ids = messages.map((m) => m.id);
    const keysToDelete = new Set<string>();
    for (const m of messages) {
      for (const a of m.attachments ?? []) {
        if (a?.key) keysToDelete.add(a.key);
      }
    }

    let pinCleared = false;
    if (ids.length > 0) {
      const convo = await this.convoRepo.findOne({
        where: { id: conversationId },
        select: ['id', 'pinnedMessageId'],
      });
      if (convo?.pinnedMessageId && ids.includes(convo.pinnedMessageId)) {
        convo.pinnedMessageId = null;
        await this.convoRepo.save(convo);
        pinCleared = true;
      }
      await this.reactionRepo.delete({ messageId: In(ids) });
      await this.savedMsgRepo.delete({ messageId: In(ids) });
      await this.msgRepo.delete(ids);
    }
    for (const key of keysToDelete) {
      await this.storage.delete(key);
    }
    return { deletedIds: ids, pinCleared };
  }

  /** Удалить все сообщения диалога и файлы вложений (для удаления группы). */
  async deleteAllMessagesForConversation(
    conversationId: string,
  ): Promise<void> {
    const messages = await this.msgRepo.find({ where: { conversationId } });
    const keysToDelete = new Set<string>();
    for (const m of messages) {
      for (const a of m.attachments ?? []) {
        if (a?.key) keysToDelete.add(a.key);
      }
    }
    await this.convoRepo.update(
      { id: conversationId },
      { pinnedMessageId: null },
    );
    await this.msgRepo.delete({ conversationId });
    for (const key of keysToDelete) {
      await this.storage.delete(key);
    }
  }

  /**
   * Редактировать сообщение. Только автор (senderId === userId) может редактировать.
   * Обновляется только текст (content). Вложения не меняются.
   */
  async updateMessage(
    conversationId: string,
    userId: string,
    messageId: string,
    content: string,
  ): Promise<{
    id: string;
    conversationId: string;
    senderId: string;
    seq: number;
    content: string;
    attachments: MessageAttachment[];
    createdAt: Date;
    editedAt: Date | null;
    replyToId?: string | null;
    forwardedFrom?: MessageForwardedFromPublic;
    reactions: MessageReactionGroup[];
  }> {
    const convo = await this.requireConversationAsParticipant(
      conversationId,
      userId,
    );
    const text = (content ?? '').trim();
    if (!text) throw new BadRequestException('content required');
    if (text.length > 5000) throw new BadRequestException('content too long');

    const msg = await this.msgRepo.findOne({
      where: { id: messageId, conversationId, senderId: userId },
    });
    if (!msg) throw new NotFoundException('Message not found');

    msg.content = text;
    msg.editedAt = new Date();
    await this.msgRepo.save(msg);

    const resolvedAttachments = await this.resolveAttachmentsForViewer(
      userId,
      conversationId,
      msg.senderId,
      msg.attachments ?? [],
      convo,
    );
    const reactionMap = await this.reactionGroupsByMessageIds([msg.id]);
    return {
      id: msg.id,
      conversationId: msg.conversationId,
      senderId: msg.senderId,
      seq: msg.seq,
      content: msg.content,
      attachments: resolvedAttachments,
      createdAt: msg.createdAt,
      editedAt: msg.editedAt ?? null,
      replyToId: msg.replyToId ?? undefined,
      forwardedFrom: this.forwardedFromPublic(msg),
      reactions: reactionMap.get(msg.id) ?? [],
    };
  }

  /**
   * Оставить в сообщении только перечисленные вложения (по key, порядок как в сообщении).
   * Лишние файлы удаляются из хранилища. Если не остаётся текста и вложений — сообщение удаляется.
   */
  async updateMessageAttachments(
    conversationId: string,
    userId: string,
    messageId: string,
    keepKeys: string[],
  ): Promise<
    | {
        deleted: false;
        id: string;
        conversationId: string;
        senderId: string;
        seq: number;
        content: string;
        attachments: MessageAttachment[];
        createdAt: Date;
        editedAt: Date | null;
        replyToId?: string | null;
        forwardedFrom?: MessageForwardedFromPublic;
        reactions: MessageReactionGroup[];
      }
    | { deleted: true; messageId: string; pinCleared?: boolean }
  > {
    const convo = await this.requireConversationAsParticipant(
      conversationId,
      userId,
    );
    const msg = await this.msgRepo.findOne({
      where: { id: messageId, conversationId, senderId: userId },
    });
    if (!msg) throw new NotFoundException('Message not found');

    const current = msg.attachments ?? [];
    const currentKeys = new Set(current.map((a) => a.key));
    const keepSet = new Set(keepKeys);
    if (keepSet.size !== keepKeys.length) {
      throw new BadRequestException('duplicate attachment keys');
    }
    if (keepKeys.length > 10) {
      throw new BadRequestException('max 10 attachments');
    }
    for (const k of keepKeys) {
      if (!currentKeys.has(k)) {
        throw new BadRequestException('invalid attachment key');
      }
    }

    const nextRows = current.filter((a) => keepSet.has(a.key));
    if (nextRows.length !== keepKeys.length) {
      throw new BadRequestException('attachment key mismatch');
    }

    const removedKeys = current
      .map((a) => a.key)
      .filter((k) => !keepSet.has(k));
    const text = (msg.content ?? '').trim();

    if (nextRows.length === 0 && !text) {
      const { pinCleared } = await this.deleteMessages(conversationId, userId, [
        messageId,
      ]);
      return { deleted: true, messageId, pinCleared };
    }

    for (const key of removedKeys) {
      await this.storage.delete(key);
    }

    msg.attachments = nextRows.map((a) => ({
      type: a.type,
      key: a.key,
      durationMs: a.durationMs,
    }));
    msg.editedAt = new Date();
    await this.msgRepo.save(msg);

    const resolvedAttachments = await this.resolveAttachmentsForViewer(
      userId,
      conversationId,
      msg.senderId,
      msg.attachments ?? [],
      convo,
    );
    const reactionMap = await this.reactionGroupsByMessageIds([msg.id]);
    return {
      deleted: false,
      id: msg.id,
      conversationId: msg.conversationId,
      senderId: msg.senderId,
      seq: msg.seq,
      content: msg.content,
      attachments: resolvedAttachments,
      createdAt: msg.createdAt,
      editedAt: msg.editedAt ?? null,
      replyToId: msg.replyToId ?? undefined,
      forwardedFrom: this.forwardedFromPublic(msg),
      reactions: reactionMap.get(msg.id) ?? [],
    };
  }
}
