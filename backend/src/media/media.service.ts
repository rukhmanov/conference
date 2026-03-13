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

  /** Проверить, может ли пользователь получить доступ к медиа по ключу (участник чата с сообщением). */
  async canUserAccessKey(userId: string, key: string): Promise<boolean> {
    const arrJson = JSON.stringify([{ key }]);
    const msg = await this.msgRepo
      .createQueryBuilder('m')
      .where("COALESCE(m.attachments, '[]'::jsonb) @> CAST(:arr AS jsonb)")
      .setParameter('arr', arrJson)
      .getOne();
    if (!msg) return false;
    const isParticipant = await this.partRepo.exist({
      where: { conversationId: msg.conversationId, userId },
    });
    return isParticipant;
  }
}
