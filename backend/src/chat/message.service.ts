import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, In, Repository } from 'typeorm';
import { Message } from './entities/message.entity';
import { ConversationParticipant } from './entities/conversation-participant.entity';
import { Conversation } from './entities/conversation.entity';
import { StorageService } from '../media/storage.service';
import { peerRestrictsViewerInDirect } from './block-status.util';
import { FriendshipService } from './friendship.service';
import { UserService } from './user.service';
import { PushService } from '../push/push.service';

export type MessageAttachment = {
  type: 'image' | 'video' | 'voice';
  key: string;
  url?: string;
  durationMs?: number;
};

@Injectable()
export class MessageService implements OnModuleInit {
  private readonly log = new Logger(MessageService.name);

  constructor(
    @InjectRepository(Message) private readonly msgRepo: Repository<Message>,
    @InjectRepository(ConversationParticipant)
    private readonly partRepo: Repository<ConversationParticipant>,
    @InjectRepository(Conversation)
    private readonly convoRepo: Repository<Conversation>,
    private readonly storage: StorageService,
    private readonly friendships: FriendshipService,
    private readonly users: UserService,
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

  private async loadConversation(conversationId: string): Promise<Conversation | null> {
    return this.convoRepo.findOne({ where: { id: conversationId } });
  }

  /** В личке не показываем вложения сообщений того, кто вас заблокировал. */
  private async resolveAttachmentsForViewer(
    viewerId: string,
    conversationId: string,
    senderId: string,
    raw: Message['attachments'],
  ): Promise<MessageAttachment[]> {
    const convo = await this.loadConversation(conversationId);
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
  private async prefetchUrlsForKeys(keys: string[]): Promise<Map<string, string>> {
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

  /** Карта цитат replyTo по id (один запрос с IN вместо OR по id). */
  private async fetchReplySnapshotMap(
    replyToIds: string[],
  ): Promise<
    Map<string, { id: string; content: string; senderId: string }>
  > {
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
      if (this.directHidesPeerAttachments(convo, viewerId, m.senderId, hideMap)) continue;
      for (const a of m.attachments ?? []) keys.push(a.key);
    }
    const urlByKey = await this.prefetchUrlsForKeys(keys);
    return rows.map((m) => {
      if (this.directHidesPeerAttachments(convo, viewerId, m.senderId, hideMap)) {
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
    const [, convo] = await Promise.all([
      this.ensureParticipant(conversationId, userId),
      this.loadConversation(conversationId),
    ]);

    const limit = Math.max(1, Math.min(100, params.limit ?? 50));
    const qb = this.msgRepo
      .createQueryBuilder('m')
      .where('m.conversationId = :conversationId', { conversationId })
      .orderBy('m.seq', 'DESC')
      .addOrderBy('m.id', 'DESC')
      .take(limit);

    if (params.beforeId) {
      const before = await this.msgRepo.findOne({
        where: { id: params.beforeId },
      });
      if (before) {
        qb.andWhere(
          new Brackets((w) => {
            w.where('m.seq < :beforeSeq', { beforeSeq: before.seq }).orWhere(
              'm.seq = :beforeSeq AND m.id < :beforeId',
              {
                beforeSeq: before.seq,
                beforeId: before.id,
              },
            );
          }),
        );
      }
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

    const result: Array<{
      id: string;
      conversationId: string;
      senderId: string;
      content: string;
      attachments: MessageAttachment[];
      createdAt: Date;
      seq: number;
      replyToId?: string | null;
      replyTo?: { id: string; content: string; senderId: string };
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
        seq: m.seq,
        replyToId: m.replyToId ?? undefined,
        replyTo: replyTo ?? undefined,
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
    const [, convo] = await Promise.all([
      this.ensureParticipant(conversationId, userId),
      this.loadConversation(conversationId),
    ]);

    const limit = Math.max(1, Math.min(100, params.limit ?? 50));
    const qb = this.msgRepo
      .createQueryBuilder('m')
      .where('m.conversationId = :conversationId', { conversationId })
      .orderBy('m.seq', 'ASC')
      .addOrderBy('m.id', 'ASC')
      .take(limit);

    if (params.afterId) {
      const after = await this.msgRepo.findOne({
        where: { id: params.afterId, conversationId },
      });
      if (after) {
        qb.andWhere(
          new Brackets((w) => {
            w.where('m.seq > :afterSeq', { afterSeq: after.seq }).orWhere(
              'm.seq = :afterSeq AND m.id > :afterId',
              { afterSeq: after.seq, afterId: after.id },
            );
          }),
        );
      }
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

    const result: Array<{
      id: string;
      conversationId: string;
      senderId: string;
      content: string;
      attachments: MessageAttachment[];
      createdAt: Date;
      seq: number;
      replyToId?: string | null;
      replyTo?: { id: string; content: string; senderId: string };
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
        seq: m.seq,
        replyToId: m.replyToId ?? undefined,
        replyTo: replyTo ?? undefined,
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
      seq: number;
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
      seq: m.seq,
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
  ) {
    await this.ensureParticipant(conversationId, userId);
    const convo = await this.loadConversation(conversationId);
    if (!convo) throw new NotFoundException('Conversation not found');
    await this.friendships.assertCanSendDirectMessage(userId, convo);
    const text = (content ?? '').trim();
    const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
    if (!text && !hasAttachments) {
      throw new BadRequestException('content or attachments required');
    }
    if (text.length > 5000) throw new BadRequestException('content too long');
    if (hasAttachments && attachments.length > 10) {
      throw new BadRequestException('max 10 attachments per message');
    }

    let replyTo: { id: string; content: string; senderId: string } | undefined;
    if (replyToId) {
      const replyMsg = await this.msgRepo.findOne({
        where: { id: replyToId, conversationId },
        select: ['id', 'content', 'senderId'],
      });
      if (!replyMsg)
        throw new BadRequestException('replyToId: message not found');
      replyTo = {
        id: replyMsg.id,
        content: replyMsg.content,
        senderId: replyMsg.senderId,
      };
    }

    // seq монотонно растёт внутри conversation.
    const maxRows: Array<{ max: string | null }> = await this.msgRepo.query(
      'SELECT MAX(seq)::text AS max FROM messages WHERE "conversationId" = $1',
      [conversationId],
    );
    const maxSeqRaw = maxRows?.[0]?.max;
    const maxSeq = maxSeqRaw != null ? Number(maxSeqRaw) : 0;
    const nextSeq = maxSeq + 1;

    const msg = await this.msgRepo.save(
      this.msgRepo.create({
        conversationId,
        senderId: userId,
        content: text || '',
        seq: nextSeq,
        attachments: hasAttachments
          ? attachments.map((a) => ({
              type: a.type,
              key: a.key,
              durationMs: a.durationMs,
            }))
          : [],
        replyToId: replyToId || null,
      }),
    );

    const resolvedAttachments = await this.resolveAttachmentsForViewer(
      userId,
      conversationId,
      msg.senderId,
      msg.attachments ?? [],
    );

    void this.sendPushForNewMessage({
      conversationId,
      senderId: userId,
      text: text || '',
      hasAttachments,
      messageId: msg.id,
    }).catch((err) =>
      this.log.warn(
        `push notify: ${err instanceof Error ? err.message : String(err)}`,
      ),
    );

    return {
      id: msg.id,
      conversationId: msg.conversationId,
      senderId: msg.senderId,
      content: msg.content,
      attachments: resolvedAttachments,
      createdAt: msg.createdAt,
      seq: msg.seq,
      replyToId: msg.replyToId ?? undefined,
      replyTo: replyTo ?? undefined,
    };
  }

  private async sendPushForNewMessage(params: {
    conversationId: string;
    senderId: string;
    text: string;
    hasAttachments: boolean;
    messageId: string;
  }): Promise<void> {
    const { conversationId, senderId, text, hasAttachments, messageId } =
      params;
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
  ): Promise<string[]> {
    if (!messageIds?.length) return [];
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

    if (ids.length > 0) {
      await this.msgRepo.delete(ids);
    }
    for (const key of keysToDelete) {
      await this.storage.delete(key);
    }
    return ids;
  }

  /** Удалить все сообщения диалога и файлы вложений (для удаления группы). */
  async deleteAllMessagesForConversation(conversationId: string): Promise<void> {
    const messages = await this.msgRepo.find({ where: { conversationId } });
    const keysToDelete = new Set<string>();
    for (const m of messages) {
      for (const a of m.attachments ?? []) {
        if (a?.key) keysToDelete.add(a.key);
      }
    }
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
  }> {
    await this.ensureParticipant(conversationId, userId);
    const text = (content ?? '').trim();
    if (!text) throw new BadRequestException('content required');
    if (text.length > 5000) throw new BadRequestException('content too long');

    const msg = await this.msgRepo.findOne({
      where: { id: messageId, conversationId, senderId: userId },
    });
    if (!msg) throw new NotFoundException('Message not found');

    msg.content = text;
    await this.msgRepo.save(msg);

    const resolvedAttachments = await this.resolveAttachmentsForViewer(
      userId,
      conversationId,
      msg.senderId,
      msg.attachments ?? [],
    );
    return {
      id: msg.id,
      conversationId: msg.conversationId,
      senderId: msg.senderId,
      seq: msg.seq,
      content: msg.content,
      attachments: resolvedAttachments,
      createdAt: msg.createdAt,
    };
  }
}
