import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Message } from '../chat/entities/message.entity';
import { ConversationParticipant } from '../chat/entities/conversation-participant.entity';
import { Conversation } from '../chat/entities/conversation.entity';
import {
  directBlockStatusFromRow,
  peerRestrictsViewerInDirect,
} from '../chat/block-status.util';
import { Friendship } from '../chat/entities/friendship.entity';

function normalizePair(
  a: string,
  b: string,
): { userAId: string; userBId: string } {
  return a < b ? { userAId: a, userBId: b } : { userAId: b, userBId: a };
}

@Injectable()
export class MediaService {
  constructor(
    @InjectRepository(Message) private readonly msgRepo: Repository<Message>,
    @InjectRepository(ConversationParticipant)
    private readonly partRepo: Repository<ConversationParticipant>,
    @InjectRepository(Conversation)
    private readonly convoRepo: Repository<Conversation>,
    @InjectRepository(Friendship)
    private readonly friendshipRepo: Repository<Friendship>,
  ) {}

  /** Заблокированный не может скачать медиа из лички того, кто его заблокировал. */
  private async isBlockeeBlockedFromSendersMediaInDirect(
    viewerId: string,
    senderId: string,
    conversationId: string,
  ): Promise<boolean> {
    if (viewerId === senderId) return false;
    const convo = await this.convoRepo.findOne({
      where: { id: conversationId },
    });
    if (!convo || convo.type !== 'direct') return false;
    const pair = normalizePair(viewerId, senderId);
    const row = await this.friendshipRepo.findOne({ where: pair });
    const st = directBlockStatusFromRow(row, viewerId);
    return peerRestrictsViewerInDirect(st);
  }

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
      if (!isParticipant) return false;
      if (
        await this.isBlockeeBlockedFromSendersMediaInDirect(
          userId,
          msg.senderId,
          msg.conversationId,
        )
      ) {
        return false;
      }
      return true;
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
