import {
  Body,
  Controller,
  Post,
  Headers,
  BadRequestException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { LivekitService } from './livekit.service';
import { VideoRoomJoinToken } from '../chat/entities/video-room-join-token.entity';
import { User } from '../chat/entities/user.entity';

class TokenDto {
  roomName: string;
  participantIdentity?: string;
  participantName?: string;
}

class TokenByJoinDto {
  joinToken: string;
}

interface JwtPayload {
  sub: string;
  email?: string;
  displayName?: string;
  firstName?: string;
  lastName?: string;
}

@Controller('livekit')
export class LivekitController {
  private readonly logger = new Logger(LivekitController.name);

  constructor(
    private readonly livekit: LivekitService,
    private readonly jwtService: JwtService,
    @InjectRepository(VideoRoomJoinToken)
    private readonly joinRepo: Repository<VideoRoomJoinToken>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
  ) {}

  @Post('token')
  async getToken(
    @Body() dto: TokenDto,
    @Headers('authorization') authorization?: string,
    @Headers('host') hostHeader?: string,
    @Headers('x-forwarded-proto') forwardedProto?: string,
  ): Promise<{ token: string; serverUrl: string }> {
    const resolveServerUrl = (): string => {
      let url = this.livekit.clientServerUrl;
      const host = hostHeader?.replace(/:443$/, '');
      try {
        const u = new URL(url);
        const usePublicHost =
          host &&
          (u.hostname === 'localhost' || u.hostname === 'livekit') &&
          !host.startsWith('localhost');
        if (usePublicHost) {
          const scheme = forwardedProto === 'https' ? 'wss' : 'ws';
          url = `${scheme}://${host}`;
          if (u.hostname === 'livekit') {
            this.logger.warn(
              `LIVEKIT_URL указывает на внутренний хост livekit; для клиента подставлен ${url}. Задайте LIVEKIT_PUBLIC_URL (публичный wss:// URL LiveKit) в .env.`,
            );
          } else {
            this.logger.warn(
              `LIVEKIT_URL указывает на localhost; для клиента подставлен ${url}. Для стабильного прода задайте LIVEKIT_PUBLIC_URL или LIVEKIT_URL с публичным wss://.`,
            );
          }
        }
      } catch {
        // оставляем url как есть
      }
      return url;
    };

    try {
      const bearer = authorization?.startsWith('Bearer ')
        ? authorization.slice(7)
        : null;
      const roomName = dto.roomName?.trim();
      if (!roomName) {
        throw new BadRequestException('Укажите название комнаты');
      }
      const anonymousIdentity =
        dto.participantIdentity?.trim() || `anon_${randomUUID()}`;
      const anonymousName = dto.participantName?.trim() || 'Аноним';

      if (!bearer) {
        const token = await this.livekit.createToken({
          roomName,
          participantIdentity: anonymousIdentity,
          participantName: anonymousName,
        });
        return { token, serverUrl: resolveServerUrl() };
      }

      try {
        const payload = this.jwtService.verify<JwtPayload>(bearer);
        if (payload?.sub) {
          const identity = payload.sub;
          const name =
            payload.displayName ||
            [payload.firstName, payload.lastName].filter(Boolean).join(' ') ||
            payload.email?.split('@')[0] ||
            identity;
          const token = await this.livekit.createToken({
            roomName: dto.roomName,
            participantIdentity: identity,
            participantName: name,
          });
          return { token, serverUrl: resolveServerUrl() };
        }
      } catch {
        // JWT невалидный или истёкший — выдаём анонимный токен
      }
      const token = await this.livekit.createToken({
        roomName,
        participantIdentity: anonymousIdentity,
        participantName: anonymousName,
      });
      return { token, serverUrl: resolveServerUrl() };
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      this.logger.error(
        'LiveKit token error',
        err instanceof Error ? err.stack : String(err),
      );
      throw new InternalServerErrorException(
        'Не удалось выдать токен для комнаты. Проверьте настройки сервера.',
      );
    }
  }

  /**
   * Выдаёт LiveKit token по одноразовому joinToken (без JWT).
   * joinToken создаётся при переходе из чата на отдельный домен конференции.
   */
  @Post('token-by-join')
  async tokenByJoin(
    @Body() dto: TokenByJoinDto,
    @Headers('host') hostHeader?: string,
    @Headers('x-forwarded-proto') forwardedProto?: string,
  ): Promise<{ token: string; serverUrl: string }> {
    const resolveServerUrl = (): string => {
      let url = this.livekit.clientServerUrl;
      const host = hostHeader?.replace(/:443$/, '');
      try {
        const u = new URL(url);
        const usePublicHost =
          host &&
          (u.hostname === 'localhost' || u.hostname === 'livekit') &&
          !host.startsWith('localhost');
        if (usePublicHost) {
          const scheme = forwardedProto === 'https' ? 'wss' : 'ws';
          url = `${scheme}://${host}`;
          if (u.hostname === 'livekit') {
            this.logger.warn(
              `LIVEKIT_URL указывает на внутренний хост livekit; для клиента подставлен ${url}. Задайте LIVEKIT_PUBLIC_URL (публичный wss:// URL LiveKit) в .env.`,
            );
          } else {
            this.logger.warn(
              `LIVEKIT_URL указывает на localhost; для клиента подставлен ${url}. Для стабильного прода задайте LIVEKIT_PUBLIC_URL или LIVEKIT_URL с публичным wss://.`,
            );
          }
        }
      } catch {
        // оставляем url как есть
      }
      return url;
    };

    try {
      const joinToken = dto?.joinToken?.trim();
      if (!joinToken) throw new BadRequestException('joinToken is required');

      const record = await this.joinRepo.findOne({
        where: { token: joinToken },
      });
      if (!record) throw new BadRequestException('joinToken is invalid');
      if (record.expiresAt.getTime() <= Date.now()) {
        await this.joinRepo.delete({ id: record.id });
        throw new BadRequestException('joinToken expired');
      }

      // одноразовый: инвалидируем сразу
      await this.joinRepo.delete({ id: record.id });

      const user = await this.userRepo.findOne({
        where: { id: record.userId },
      });
      const name =
        user?.displayName || user?.email?.split('@')[0] || record.userId;
      const token = await this.livekit.createToken({
        roomName: record.roomName,
        participantIdentity: record.userId,
        participantName: name,
      });
      return { token, serverUrl: resolveServerUrl() };
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      this.logger.error(
        'LiveKit token-by-join error',
        err instanceof Error ? err.stack : String(err),
      );
      throw new InternalServerErrorException(
        'Не удалось выдать токен для комнаты. Проверьте настройки сервера.',
      );
    }
  }
}
