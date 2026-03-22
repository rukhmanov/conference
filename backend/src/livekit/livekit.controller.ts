import {
  Body,
  Controller,
  Post,
  Headers,
  BadRequestException,
  ForbiddenException,
  InternalServerErrorException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { LivekitService } from './livekit.service';
import { VideoRoom } from '../chat/entities/video-room.entity';
import { ConversationParticipant } from '../chat/entities/conversation-participant.entity';
import { User } from '../chat/entities/user.entity';
import type { JwtPayload } from '../auth/jwt-auth.guard';

class TokenDto {
  roomName: string;
  participantIdentity?: string;
  participantName?: string;
}

@Controller('livekit')
export class LivekitController {
  private readonly logger = new Logger(LivekitController.name);

  constructor(
    private readonly livekit: LivekitService,
    private readonly jwtService: JwtService,
    @InjectRepository(VideoRoom)
    private readonly videoRoomRepo: Repository<VideoRoom>,
    @InjectRepository(ConversationParticipant)
    private readonly partRepo: Repository<ConversationParticipant>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
  ) {}

  /**
   * Токен для LiveKit в одном приложении с чатом.
   * Комната из чата (есть в video_rooms) — только для участников диалога и только с JWT.
   * Комната «с улицы» (/conference/home, id без записи в video_rooms) — можно как гость.
   */
  @Post('token')
  async getToken(
    @Body() dto: TokenDto,
    @Headers('authorization') authorization?: string,
    @Headers('host') hostHeader?: string,
    @Headers('x-forwarded-proto') forwardedProto?: string,
  ): Promise<{ token: string; serverUrl: string }> {
    try {
      const roomName = dto.roomName?.trim();
      if (!roomName) {
        throw new BadRequestException('Укажите название комнаты');
      }

      const videoRoom = await this.videoRoomRepo.findOne({
        where: { livekitRoomName: roomName },
      });

      const bearer = authorization?.startsWith('Bearer ')
        ? authorization.slice(7)
        : null;

      let jwtUser: JwtPayload | null = null;
      if (bearer) {
        try {
          jwtUser = this.jwtService.verify<JwtPayload>(bearer);
        } catch {
          jwtUser = null;
        }
      }
      const userId = jwtUser?.sub ?? null;

      if (videoRoom) {
        if (!userId) {
          throw new UnauthorizedException(
            'Войдите в аккаунт, чтобы присоединиться к звонку из чата',
          );
        }
        const isParticipant = await this.partRepo.exist({
          where: { conversationId: videoRoom.conversationId, userId },
        });
        if (!isParticipant) {
          throw new ForbiddenException('Нет доступа к этой комнате');
        }
      }

      const anonymousIdentity =
        dto.participantIdentity?.trim() || `anon_${randomUUID()}`;
      const anonymousName = dto.participantName?.trim() || 'Аноним';

      let participantIdentity: string;
      let participantName: string;

      if (userId) {
        participantIdentity = userId;
        const fromDto = dto.participantName?.trim();
        const fromJwt =
          jwtUser?.name?.trim() || jwtUser?.email?.split('@')[0] || null;
        const fromDb = await this.displayNameFromDb(userId);
        participantName = fromDto || fromJwt || fromDb || anonymousName;
      } else {
        participantIdentity = anonymousIdentity;
        participantName = anonymousName;
      }

      const token = await this.livekit.createToken({
        roomName,
        participantIdentity,
        participantName,
      });
      const serverUrl = this.livekit.resolvePublicWebSocketUrl(
        hostHeader,
        forwardedProto,
      );
      return { token, serverUrl };
    } catch (err) {
      if (
        err instanceof BadRequestException ||
        err instanceof UnauthorizedException ||
        err instanceof ForbiddenException
      ) {
        throw err;
      }
      this.logger.error(
        'LiveKit token error',
        err instanceof Error ? err.stack : String(err),
      );
      throw new InternalServerErrorException(
        'Не удалось выдать токен для комнаты. Проверьте настройки сервера.',
      );
    }
  }

  private async displayNameFromDb(userId: string): Promise<string | null> {
    const u = await this.userRepo.findOne({ where: { id: userId } });
    if (!u) return null;
    const dn = u.displayName?.trim();
    if (dn) return dn;
    const em = u.email?.split('@')[0];
    return em || null;
  }
}
