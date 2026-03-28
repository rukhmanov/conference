import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConversationDraft } from './entities/conversation-draft.entity';
import { ConversationParticipant } from './entities/conversation-participant.entity';

@Injectable()
export class ConversationDraftService {
  constructor(
    @InjectRepository(ConversationDraft)
    private readonly draftRepo: Repository<ConversationDraft>,
    @InjectRepository(ConversationParticipant)
    private readonly partRepo: Repository<ConversationParticipant>,
  ) {}

  private async ensureParticipant(
    conversationId: string,
    userId: string,
  ): Promise<void> {
    const ok = await this.partRepo.exist({
      where: { conversationId, userId },
    });
    if (!ok) throw new NotFoundException('Conversation not found');
  }

  async getDraft(
    conversationId: string,
    userId: string,
  ): Promise<{ text: string; updatedAt: Date }> {
    await this.ensureParticipant(conversationId, userId);
    const row = await this.draftRepo.findOne({
      where: { conversationId, userId },
    });
    return {
      text: row?.body ?? '',
      updatedAt: row?.updatedAt ?? new Date(0),
    };
  }

  async putDraft(
    conversationId: string,
    userId: string,
    text: string,
  ): Promise<{ text: string; updatedAt: Date }> {
    await this.ensureParticipant(conversationId, userId);
    const t = (text ?? '').slice(0, 5000);
    let row = await this.draftRepo.findOne({
      where: { conversationId, userId },
    });
    if (!row) {
      row = this.draftRepo.create({
        userId,
        conversationId,
        body: t,
      });
    } else {
      row.body = t;
    }
    await this.draftRepo.save(row);
    return { text: row.body, updatedAt: row.updatedAt };
  }
}
