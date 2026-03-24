import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { VideoRoom } from './entities/video-room.entity';
import { ConversationParticipant } from './entities/conversation-participant.entity';

@Injectable()
export class RoomLinkService {
  constructor(
    @InjectRepository(VideoRoom)
    private readonly videoRoomRepo: Repository<VideoRoom>,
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

  /**
   * Создаёт или возвращает комнату LiveKit для диалога.
   * Клиент открывает /conference/room/:roomName в том же SPA (без одноразовых токенов и отдельного домена).
   */
  async createOrGetJoinLink(params: {
    conversationId: string;
    userId: string;
  }) {
    const { conversationId, userId } = params;
    await this.ensureParticipant(conversationId, userId);

    let room = await this.videoRoomRepo.findOne({ where: { conversationId } });
    if (!room) {
      room = await this.videoRoomRepo.save(
        this.videoRoomRepo.create({
          conversationId,
          livekitRoomName: randomUUID(),
          createdById: userId,
        }),
      );
    }

    return { roomName: room.livekitRoomName };
  }

  /** UUID комнаты LiveKit → id беседы, если пользователь её участник. */
  async resolveConversationForParticipant(params: {
    livekitRoomName: string;
    userId: string;
  }): Promise<string | null> {
    const name = params.livekitRoomName?.trim();
    if (!name) return null;
    const vr = await this.videoRoomRepo.findOne({
      where: { livekitRoomName: name },
    });
    if (!vr) return null;
    const ok = await this.partRepo.exist({
      where: { conversationId: vr.conversationId, userId: params.userId },
    });
    return ok ? vr.conversationId : null;
  }
}
