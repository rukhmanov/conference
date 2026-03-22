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
   * URL, который отдаём клиенту (браузеру). LiveKit SDK сам добавляет путь /rtc,
   * поэтому отдаём только origin (без /rtc), иначе получится /rtc/rtc.
   */
  get clientServerUrl(): string {
    let url =
      process.env.LIVEKIT_PUBLIC_URL ||
      process.env.LIVEKIT_URL ||
      'ws://localhost:7880';
    if (process.env.NODE_ENV === 'production') {
      if (url.startsWith('ws://')) {
        this.logger.warn(
          'LIVEKIT_URL задан как ws://; для клиента отдаём wss://. Задайте LIVEKIT_URL=wss://...',
        );
        url = 'wss://' + url.slice(5);
      }
      try {
        const u = new URL(url);
        if (u.pathname === '/rtc' || u.pathname === '/rtc/') u.pathname = '';
        url = u.toString().replace(/\/$/, '');
      } catch {
        // оставляем url как есть
      }
    }
    return url;
  }

  constructor() {
    const isProd = process.env.NODE_ENV === 'production';
    const clientUrl =
      process.env.LIVEKIT_PUBLIC_URL || process.env.LIVEKIT_URL || '';
    if (clientUrl.includes('conference.parsefal.ru')) {
      this.logger.warn(
        'LIVEKIT_URL/LIVEKIT_PUBLIC_URL указывает на неиспользуемый хост conference.parsefal.ru. ' +
          'Укажите рабочий WebSocket URL вашего LiveKit (например wss://livekit.example.com или ws://localhost:7880).',
      );
    }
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
