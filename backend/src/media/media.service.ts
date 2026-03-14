import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Message } from '../chat/entities/message.entity';
import { ConversationParticipant } from '../chat/entities/conversation-participant.entity';

@Injectable()
export class MediaService {
  constructor(
    @InjectRepository(Message) private readonly msgRepo: Repository<Message>,
    @InjectRepository(ConversationParticipant)
    private readonly partRepo: Repository<ConversationParticipant>,
  ) {}

  /** Проверить, может ли пользователь получить доступ к медиа по ключу (участник чата с сообщением или автор только что загруженного вложения). */
  async canUserAccessKey(userId: string, key: string): Promise<boolean> {
    const arrJson = JSON.stringify([{ key }]);
    const msg = await this.msgRepo
      .createQueryBuilder('m')
      .where("COALESCE(m.attachments, '[]'::jsonb) @> CAST(:arr AS jsonb)")
      .setParameter('arr', arrJson)
      .getOne();
    if (msg) {
      const isParticipant = await this.partRepo.exist({
        where: { conversationId: msg.conversationId, userId },
      });
      return isParticipant;
    }
    // Ключ ещё не в сообщении — превью только что загруженного вложения. Формат: media/{conversationId|userId}/{uuid}.ext
    const parts = key.split('/').filter(Boolean);
    if (parts.length < 2 || parts[0] !== 'media') return false;
    const ownerOrConversationId = parts[1];
    const isParticipant = await this.partRepo.exist({
      where: { conversationId: ownerOrConversationId, userId },
    });
    if (isParticipant) return true;
    return ownerOrConversationId === userId;
  }
}
