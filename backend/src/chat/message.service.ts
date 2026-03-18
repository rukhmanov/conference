import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, Repository } from 'typeorm';
import { Message } from './entities/message.entity';
import { ConversationParticipant } from './entities/conversation-participant.entity';
import { StorageService } from '../media/storage.service';

export type MessageAttachment = {
  type: 'image' | 'video' | 'voice';
  key: string;
  url?: string;
  durationMs?: number;
};

@Injectable()
export class MessageService {
  constructor(
    @InjectRepository(Message) private readonly msgRepo: Repository<Message>,
    @InjectRepository(ConversationParticipant)
    private readonly partRepo: Repository<ConversationParticipant>,
    private readonly storage: StorageService,
  ) {}

  private async ensureParticipant(
    conversationId: string,
    userId: string,
  ): Promise<void> {
    const ok = await this.partRepo.exist({ where: { conversationId, userId } });
    if (!ok) throw new NotFoundException('Conversation not found');
  }

  async listMessages(params: {
    conversationId: string;
    userId: string;
    beforeId?: string;
    limit?: number;
  }) {
    const { conversationId, userId } = params;
    await this.ensureParticipant(conversationId, userId);

    const limit = Math.max(1, Math.min(100, params.limit ?? 50));
    const qb = this.msgRepo
      .createQueryBuilder('m')
      .where('m.conversationId = :conversationId', { conversationId })
      .orderBy('m.createdAt', 'DESC')
      .addOrderBy('m.id', 'DESC')
      .take(limit);

    if (params.beforeId) {
      const before = await this.msgRepo.findOne({
        where: { id: params.beforeId },
      });
      if (before) {
        qb.andWhere(
          new Brackets((w) => {
            w.where('m.createdAt < :beforeCreatedAt', {
              beforeCreatedAt: before.createdAt,
            }).orWhere('m.createdAt = :beforeCreatedAt AND m.id < :beforeId', {
              beforeCreatedAt: before.createdAt,
              beforeId: before.id,
            });
          }),
        );
      }
    }

    const rows = await qb.getMany();
    const replyToIds = [
      ...new Set(rows.map((m) => m.replyToId).filter(Boolean)),
    ] as string[];
    const replyMap = new Map<
      string,
      { id: string; content: string; senderId: string }
    >();
    if (replyToIds.length > 0) {
      const replyMsgs = await this.msgRepo.find({
        where: replyToIds.map((id) => ({ id })),
        select: ['id', 'content', 'senderId'],
      });
      for (const r of replyMsgs) {
        replyMap.set(r.id, {
          id: r.id,
          content: r.content,
          senderId: r.senderId,
        });
      }
    }

    const result: Array<{
      id: string;
      conversationId: string;
      senderId: string;
      content: string;
      attachments: MessageAttachment[];
      createdAt: Date;
      replyToId?: string | null;
      replyTo?: { id: string; content: string; senderId: string };
    }> = [];
    for (const m of rows) {
      const attachments = await this.resolveAttachmentUrls(m.attachments);
      const replyTo = m.replyToId ? replyMap.get(m.replyToId) : undefined;
      result.push({
        id: m.id,
        conversationId: m.conversationId,
        senderId: m.senderId,
        content: m.content,
        attachments,
        createdAt: m.createdAt,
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
    const out: MessageAttachment[] = [];
    for (const a of attachments) {
      const url = await this.storage.getUrl(a.key);
      out.push({
        type: a.type,
        key: a.key,
        durationMs: a.durationMs,
        ...(url ? { url } : {}),
      });
    }
    return out;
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
      .orderBy('m.createdAt', 'ASC')
      .addOrderBy('m.id', 'ASC')
      .take(Math.max(1, Math.min(50, params.limit ?? 20)));

    const rows = await qb.getMany();
    return rows.map((m) => ({
      id: m.id,
      conversationId: m.conversationId,
      senderId: m.senderId,
      content: m.content,
      createdAt: m.createdAt,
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
          w.where('m.createdAt < :cAt', { cAt: center.createdAt }).orWhere(
            'm.createdAt = :cAt AND m.id < :cId',
            { cAt: center.createdAt, cId: center.id },
          );
        }),
      )
      .orderBy('m.createdAt', 'DESC')
      .addOrderBy('m.id', 'DESC')
      .take(Math.max(0, Math.min(100, params.beforeLimit ?? 25)));

    const afterQb = this.msgRepo
      .createQueryBuilder('m')
      .where('m.conversationId = :conversationId', { conversationId })
      .andWhere(
        new Brackets((w) => {
          w.where('m.createdAt > :cAt', { cAt: center.createdAt }).orWhere(
            'm.createdAt = :cAt AND m.id > :cId',
            { cAt: center.createdAt, cId: center.id },
          );
        }),
      )
      .orderBy('m.createdAt', 'ASC')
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

    const msg = await this.msgRepo.save(
      this.msgRepo.create({
        conversationId,
        senderId: userId,
        content: text || '',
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

    const resolvedAttachments = await this.resolveAttachmentUrls(
      msg.attachments ?? [],
    );
    return {
      id: msg.id,
      conversationId: msg.conversationId,
      senderId: msg.senderId,
      content: msg.content,
      attachments: resolvedAttachments,
      createdAt: msg.createdAt,
      replyToId: msg.replyToId ?? undefined,
      replyTo: replyTo ?? undefined,
    };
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

    const resolvedAttachments = await this.resolveAttachmentUrls(
      msg.attachments ?? [],
    );
    return {
      id: msg.id,
      conversationId: msg.conversationId,
      senderId: msg.senderId,
      content: msg.content,
      attachments: resolvedAttachments,
      createdAt: msg.createdAt,
    };
  }
}
