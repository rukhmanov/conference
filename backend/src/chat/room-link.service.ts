import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { VideoRoom } from './entities/video-room.entity';
import { VideoRoomJoinToken } from './entities/video-room-join-token.entity';
import { ConversationParticipant } from './entities/conversation-participant.entity';

@Injectable()
export class RoomLinkService {
  constructor(
    @InjectRepository(VideoRoom)
    private readonly videoRoomRepo: Repository<VideoRoom>,
    @InjectRepository(VideoRoomJoinToken)
    private readonly joinRepo: Repository<VideoRoomJoinToken>,
    @InjectRepository(ConversationParticipant)
    private readonly partRepo: Repository<ConversationParticipant>,
  ) {}

  private conferenceBaseUrl(): string {
    const explicit = process.env.CONFERENCE_BASE_URL?.trim();
    if (explicit) return explicit.replace(/\/$/, '');
    const pub = process.env.PUBLIC_APP_URL?.trim().replace(/\/$/, '');
    if (pub) return `${pub}/conference`;
    return 'http://localhost:8080/conference';
  }

  private async ensureParticipant(
    conversationId: string,
    userId: string,
  ): Promise<void> {
    const ok = await this.partRepo.exist({ where: { conversationId, userId } });
    if (!ok) throw new NotFoundException('Conversation not found');
  }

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

    const token = randomUUID();
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 минут
    await this.joinRepo.save(
      this.joinRepo.create({
        token,
        roomName: room.livekitRoomName,
        userId,
        expiresAt,
      }),
    );

    const joinUrl = `${this.conferenceBaseUrl()}/room/${encodeURIComponent(room.livekitRoomName)}?joinToken=${encodeURIComponent(token)}`;
    return { roomName: room.livekitRoomName, joinUrl, expiresAt };
  }
}
