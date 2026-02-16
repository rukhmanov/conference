import { Injectable, Logger } from '@nestjs/common';
import { AccessToken } from 'livekit-server-sdk';

export interface TokenOptions {
  roomName: string;
  participantIdentity: string;
  participantName?: string;
}

@Injectable()
export class LivekitService {
  private readonly logger = new Logger(LivekitService.name);

  private get apiKey(): string {
    return process.env.LIVEKIT_API_KEY || 'devkey';
  }

  private get apiSecret(): string {
    return process.env.LIVEKIT_API_SECRET || 'secret';
  }

  /** URL для подключения серверного SDK (внутренний). */
  get serverUrl(): string {
    return process.env.LIVEKIT_URL || 'ws://localhost:7880';
  }

  /**
   * URL, который отдаём клиенту (браузеру). В production с HTTPS страницы
   * браузер (особенно iOS Safari) блокирует ws:// — нужен wss://.
   * Если задан LIVEKIT_PUBLIC_URL — используем его; иначе в production
   * подменяем ws:// на wss:// для того же хоста.
   */
  get clientServerUrl(): string {
    const url = process.env.LIVEKIT_PUBLIC_URL || process.env.LIVEKIT_URL || 'ws://localhost:7880';
    if (process.env.NODE_ENV !== 'production') return url;
    if (url.startsWith('wss://')) return url;
    if (url.startsWith('ws://')) {
      this.logger.warn(
        'LIVEKIT_URL задан как ws://; для клиента в production отдаём wss://. ' +
          'Для прода лучше задать LIVEKIT_URL=wss://... или LIVEKIT_PUBLIC_URL=wss://...',
      );
      return 'wss://' + url.slice(5);
    }
    return url;
  }

  constructor() {
    const isProd = process.env.NODE_ENV === 'production';
    if (isProd && (this.apiKey === 'devkey' || this.apiSecret === 'secret')) {
      this.logger.warn(
        'LIVEKIT_API_KEY/LIVEKIT_API_SECRET не заданы или равны dev-значениям. ' +
          'Задайте реальные ключи в .env на проде.',
      );
    }
  }

  async createToken(options: TokenOptions): Promise<string> {
    const { roomName, participantIdentity, participantName } = options;
    const at = new AccessToken(this.apiKey, this.apiSecret, {
      identity: participantIdentity,
      name: participantName ?? participantIdentity,
    });
    at.addGrant({ roomJoin: true, room: roomName });
    return await at.toJwt();
  }
}
