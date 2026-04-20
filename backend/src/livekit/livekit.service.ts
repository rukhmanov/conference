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

  /** Внутренний URL для серверного SDK (если понадобится). */
  get serverUrl(): string {
    return process.env.LIVEKIT_URL || 'ws://localhost:7880';
  }

  /** Старые .env часто содержат этот хост — DNS уже не резолвится. */
  private isDeadLegacyLiveKitHost(url: string): boolean {
    try {
      const u = new URL(url.replace(/^ws/i, 'http'));
      return u.hostname === 'conference.parsefal.ru';
    } catch {
      return url.includes('conference.parsefal.ru');
    }
  }

  /**
   * WebSocket origin для браузера (без пути /rtc — его добавляет SDK).
   * LIVEKIT_PUBLIC_URL — если бэкенд в Docker видит LiveKit иначе, чем браузер.
   */
  private configuredClientWebSocketOrigin(): string {
    let pub = process.env.LIVEKIT_PUBLIC_URL?.trim() || '';
    let lk = process.env.LIVEKIT_URL?.trim() || '';
    if (pub && this.isDeadLegacyLiveKitHost(pub)) {
      this.logger.warn(
        'LIVEKIT_PUBLIC_URL указывает на недоступный conference.parsefal.ru — игнорируется',
      );
      pub = '';
    }
    if (lk && this.isDeadLegacyLiveKitHost(lk)) {
      this.logger.warn(
        'LIVEKIT_URL указывает на недоступный conference.parsefal.ru — игнорируется',
      );
      lk = '';
    }

    let url = pub || lk || '';
    if (!url) {
      const app = process.env.PUBLIC_APP_URL?.trim();
      if (app) {
        try {
          const u = new URL(app);
          if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') {
            const scheme = u.protocol === 'https:' ? 'wss' : 'ws';
            url = `${scheme}://${u.host}`;
          }
        } catch {
          // ignore
        }
      }
    }
    if (!url) url = 'ws://localhost:7880';

    if (process.env.NODE_ENV === 'production') {
      if (url.startsWith('ws://')) {
        this.logger.warn(
          'LIVEKIT_URL как ws:// на проде — для клиента подставляется wss://. Лучше явно задать wss://',
        );
        url = 'wss://' + url.slice(5);
      }
      try {
        const u = new URL(url);
        if (u.pathname === '/rtc' || u.pathname === '/rtc/') u.pathname = '';
        url = u.toString().replace(/\/$/, '');
      } catch {
        // оставляем как есть
      }
    }
    return url;
  }

  private requestHostIsLocalApi(hostHeader?: string): boolean {
    if (!hostHeader) return false;
    const hostname = hostHeader.split(':')[0].toLowerCase();
    return (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '[::1]'
    );
  }

  /** true = клиенту нужен не локальный инстанс (Docker/LAN — не трогаем). */
  private livekitClientUrlLooksRemote(wsUrl: string): boolean {
    try {
      const u = new URL(wsUrl.replace(/^ws/i, 'http'));
      const h = u.hostname.toLowerCase();
      if (h === 'localhost' || h === '127.0.0.1' || h === '[::1]') return false;
      if (h === 'livekit') return false;
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Итоговый URL для клиента: при прокси API на публичный домен подменяем localhost/livekit
   * из .env на тот же host, что в запросе (типичный Docker + nginx).
   */
  resolvePublicWebSocketUrl(
    hostHeader?: string,
    forwardedProto?: string,
  ): string {
    let url = this.configuredClientWebSocketOrigin();
    const host = hostHeader?.replace(/:443$/, '');
    try {
      const u = new URL(url);
      if (this.isDeadLegacyLiveKitHost(url) && host) {
        const scheme = forwardedProto === 'https' ? 'wss' : 'ws';
        url = `${scheme}://${host}`;
      } else {
        const apiBehindPublicHost =
          host &&
          (u.hostname === 'localhost' ||
            u.hostname === '127.0.0.1' ||
            u.hostname === 'livekit') &&
          !host.startsWith('localhost');
        if (apiBehindPublicHost) {
          const scheme = forwardedProto === 'https' ? 'wss' : 'ws';
          url = `${scheme}://${host}`;
        }
      }
    } catch {
      // оставляем url
    }

    if (
      this.requestHostIsLocalApi(host) &&
      this.livekitClientUrlLooksRemote(url)
    ) {
      this.logger.warn(
        'Host API — localhost, а LIVEKIT_*/PUBLIC_APP_URL дают удалённый сигнальный URL; для dev отдаём ws://localhost:7880',
      );
      return 'ws://localhost:7880';
    }

    return url;
  }

  constructor() {
    const isProd = process.env.NODE_ENV === 'production';
    if (isProd && (this.apiKey === 'devkey' || this.apiSecret === 'secret')) {
      this.logger.warn(
        'LIVEKIT_API_KEY/LIVEKIT_API_SECRET не заданы или dev-значения — на проде задайте реальные ключи.',
      );
    }
  }

  async createToken(options: TokenOptions): Promise<string> {
    const { roomName, participantIdentity, participantName } = options;
    const at = new AccessToken(this.apiKey, this.apiSecret, {
      identity: participantIdentity,
      name: participantName ?? participantIdentity,
    });
    at.addGrant({
      roomJoin: true,
      room: roomName,
      /** иначе клиентский localParticipant.setMetadata() падает с SignalRequestError */
      canUpdateOwnMetadata: true,
    });
    return await at.toJwt();
  }
}
