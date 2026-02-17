import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, Repository } from 'typeorm';
import { Message } from './entities/message.entity';
import { ConversationParticipant } from './entities/conversation-participant.entity';

@Injectable()
export class MessageService {
  constructor(
    @InjectRepository(Message) private readonly msgRepo: Repository<Message>,
    @InjectRepository(ConversationParticipant)
    private readonly partRepo: Repository<ConversationParticipant>,
  ) {}

  private async ensureParticipant(conversationId: string, userId: string): Promise<void> {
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
      const before = await this.msgRepo.findOne({ where: { id: params.beforeId } });
      if (before) {
        qb.andWhere(
          new Brackets((w) => {
            w.where('m.createdAt < :beforeCreatedAt', { beforeCreatedAt: before.createdAt })
              .orWhere('m.createdAt = :beforeCreatedAt AND m.id < :beforeId', {
                beforeCreatedAt: before.createdAt,
                beforeId: before.id,
              });
          }),
        );
      }
    }

    const rows = await qb.getMany();
    return rows.map((m) => ({
      id: m.id,
      conversationId: m.conversationId,
      senderId: m.senderId,
      content: m.content,
      createdAt: m.createdAt,
    }));
  }

  async sendMessage(conversationId: string, userId: string, content: string) {
    await this.ensureParticipant(conversationId, userId);
    const text = content?.trim();
    if (!text) throw new BadRequestException('content is required');
    if (text.length > 5000) throw new BadRequestException('content too long');

    const msg = await this.msgRepo.save(
      this.msgRepo.create({
        conversationId,
        senderId: userId,
        content: text,
      }),
    );
    return {
      id: msg.id,
      conversationId: msg.conversationId,
      senderId: msg.senderId,
      content: msg.content,
      createdAt: msg.createdAt,
    };
  }
}

