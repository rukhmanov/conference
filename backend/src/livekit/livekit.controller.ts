import { Body, Controller, Post, Headers, BadRequestException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { LivekitService } from './livekit.service';

class TokenDto {
  roomName: string;
  participantIdentity?: string;
  participantName?: string;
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
  constructor(
    private readonly livekit: LivekitService,
    private readonly jwtService: JwtService,
  ) {}

  @Post('token')
  async getToken(
    @Body() dto: TokenDto,
    @Headers('authorization') authorization?: string,
  ): Promise<{ token: string; serverUrl: string }> {
    const bearer = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null;
    const roomName = dto.roomName?.trim();
    if (!roomName) {
      throw new BadRequestException('Укажите название комнаты');
    }
    const anonymousIdentity = dto.participantIdentity?.trim() || `anon_${randomUUID()}`;
    const anonymousName = dto.participantName?.trim() || 'Аноним';

    if (!bearer) {
      const token = await this.livekit.createToken({
        roomName,
        participantIdentity: anonymousIdentity,
        participantName: anonymousName,
      });
      return { token, serverUrl: this.livekit.serverUrl };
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
        return { token, serverUrl: this.livekit.serverUrl };
      }
    } catch {
      // JWT невалидный или истёкший — выдаём анонимный токен
    }
    const token = await this.livekit.createToken({
      roomName,
      participantIdentity: anonymousIdentity,
      participantName: anonymousName,
    });
    return { token, serverUrl: this.livekit.serverUrl };
  }
}
