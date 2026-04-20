import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { SavedMessage } from './entities/saved-message.entity';
import { Message } from './entities/message.entity';
import { ConversationParticipant } from './entities/conversation-participant.entity';

@Injectable()
export class SavedMessageService {
  constructor(
    @InjectRepository(SavedMessage)
    private readonly savedRepo: Repository<SavedMessage>,
    @InjectRepository(Message) private readonly msgRepo: Repository<Message>,
    @InjectRepository(ConversationParticipant)
    private readonly partRepo: Repository<ConversationParticipant>,
  ) {}

  private async ensureParticipant(
    conversationId: string,
    userId: string,
  ): Promise<void> {
    const ok = await this.partRepo.exist({ where: { conversationId, userId } });
    if (!ok) throw new NotFoundException('Conversation not found');
  }

  async isSaved(userId: string, messageId: string): Promise<boolean> {
    return this.savedRepo.exist({ where: { userId, messageId } });
  }

  async saveMessage(
    userId: string,
    messageId: string,
  ): Promise<{ saved: true }> {
    const msg = await this.msgRepo.findOne({ where: { id: messageId } });
    if (!msg) throw new NotFoundException('Message not found');
    await this.ensureParticipant(msg.conversationId, userId);
    const existing = await this.savedRepo.findOne({
      where: { userId, messageId },
    });
    if (existing) return { saved: true };
    await this.savedRepo.save(this.savedRepo.create({ userId, messageId }));
    return { saved: true };
  }

  async unsaveMessage(userId: string, messageId: string): Promise<void> {
    await this.savedRepo.delete({ userId, messageId });
  }

  async listSaved(
    userId: string,
    limit = 40,
  ): Promise<{
    items: Array<{
      messageId: string;
      conversationId: string;
      senderId: string;
      seq: number;
      preview: string;
      savedAt: string;
    }>;
  }> {
    const take = Math.max(1, Math.min(100, limit));
    const rows = await this.savedRepo.find({
      where: { userId },
      order: { createdAt: 'DESC' },
      take,
    });
    if (!rows.length) return { items: [] };
    const messageIds = rows.map((r) => r.messageId);
    const messages = await this.msgRepo.findBy({ id: In(messageIds) });
    const byId = new Map(messages.map((m) => [m.id, m]));
    const items: Array<{
      messageId: string;
      conversationId: string;
      senderId: string;
      seq: number;
      preview: string;
      savedAt: string;
    }> = [];
    for (const r of rows) {
      const m = byId.get(r.messageId);
      if (!m) continue;
      const text = (m.content ?? '').replace(/\s+/g, ' ').trim();
      const preview =
        text.length > 140 ? `${text.slice(0, 137)}…` : text || '…';
      items.push({
        messageId: r.messageId,
        conversationId: m.conversationId,
        senderId: m.senderId,
        seq: Number(m.seq),
        preview,
        savedAt: r.createdAt.toISOString(),
      });
    }
    return { items };
  }
}
