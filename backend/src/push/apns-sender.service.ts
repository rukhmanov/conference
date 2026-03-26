import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'node:fs';
import * as http2 from 'node:http2';
import * as jwt from 'jsonwebtoken';

/** Отправка alert-пушей через Apple Push Notification service (HTTP/2). */
@Injectable()
export class ApnsSenderService implements OnModuleInit {
  private readonly logger = new Logger(ApnsSenderService.name);
  private cachedProviderJwt: string | null = null;
  private cachedProviderJwtUntil = 0;

  constructor(private readonly config: ConfigService) {}

  onModuleInit(): void {
    if (this.isConfigured()) {
      const mode =
        this.config.get<string>('APNS_PRODUCTION') === 'true'
          ? 'production (api.push.apple.com)'
          : 'sandbox (api.sandbox.push.apple.com)';
      const topic = this.config.get<string>('APNS_BUNDLE_ID')!.trim();
      this.logger.log(`APNs ready — ${mode}, topic=${topic}`);
    } else {
      this.logger.warn(
        `APNs disabled — missing: ${this.getApnsEnvGaps().join(', ')}`,
      );
    }
  }

  /** Что не задано или невалидно (только имена переменных, без секретов). */
  getApnsEnvGaps(): string[] {
    const gaps: string[] = [];
    if (!this.config.get<string>('APNS_KEY_ID')?.trim()) gaps.push('APNS_KEY_ID');
    if (!this.config.get<string>('APNS_TEAM_ID')?.trim()) gaps.push('APNS_TEAM_ID');
    if (!this.config.get<string>('APNS_BUNDLE_ID')?.trim()) gaps.push('APNS_BUNDLE_ID');
    if (!this.getPrivateKeyPem().trim()) {
      gaps.push('APNS_P8 or readable APNS_P8_PATH');
    }
    return gaps;
  }

  isConfigured(): boolean {
    return this.getApnsEnvGaps().length === 0;
  }

  private getPrivateKeyPem(): string {
    const inline = this.config.get<string>('APNS_P8')?.trim();
    if (inline) {
      return inline.includes('\\n') ? inline.replace(/\\n/g, '\n') : inline;
    }
    const p = this.config.get<string>('APNS_P8_PATH')?.trim();
    if (p) {
      try {
        return fs.readFileSync(p, 'utf8');
      } catch (e) {
        this.logger.warn(`APNS_P8_PATH: cannot read ${p}`);
        return '';
      }
    }
    return '';
  }

  private getProviderJwt(): string {
    const now = Date.now();
    if (this.cachedProviderJwt && this.cachedProviderJwtUntil > now + 30_000) {
      return this.cachedProviderJwt;
    }
    const p8 = this.getPrivateKeyPem();
    const keyId = this.config.get<string>('APNS_KEY_ID')!.trim();
    const teamId = this.config.get<string>('APNS_TEAM_ID')!.trim();
    const signed = jwt.sign({ iss: teamId }, p8, {
      algorithm: 'ES256',
      keyid: keyId,
      expiresIn: 50 * 60,
    });
    this.cachedProviderJwt = signed;
    this.cachedProviderJwtUntil = now + 49 * 60 * 1000;
    return signed;
  }

  private apnsHost(): string {
    return this.config.get<string>('APNS_PRODUCTION') === 'true'
      ? 'api.push.apple.com'
      : 'api.sandbox.push.apple.com';
  }

  normalizeDeviceToken(token: string): string {
    return token.replace(/\s+/g, '').replace(/[<>]/g, '').toLowerCase();
  }

  /**
   * Отправить push на устройства (у каждого свой JSON: badge в APNs).
   * Возвращает map исходный token → HTTP status (200, 410, …).
   */
  async sendToDevices(
    deliveries: Array<{
      deviceToken: string;
      alert: { title: string; body: string };
      badge: number;
      rootCustomFields: Record<string, string>;
    }>,
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (!deliveries.length || !this.isConfigured()) return result;

    const host = this.apnsHost();
    const bundleId = this.config.get<string>('APNS_BUNDLE_ID')!.trim();

    const client = http2.connect(`https://${host}`);
    const providerJwt = this.getProviderJwt();

    try {
      await Promise.all(
        deliveries.map(
          ({ deviceToken: rawToken, alert, badge, rootCustomFields }) =>
            new Promise<void>((resolve) => {
              const pathToken = this.normalizeDeviceToken(rawToken);
              if (!pathToken) {
                result.set(rawToken, 400);
                resolve();
                return;
              }
              const n = Math.max(0, Math.min(2_147_483_647, Math.floor(badge)));
              const bodyObj = {
                aps: {
                  alert: { title: alert.title, body: alert.body },
                  sound: 'default',
                  badge: n,
                },
                ...rootCustomFields,
              };
              const jsonBody = JSON.stringify(bodyObj);

              const req = client.request({
                ':method': 'POST',
                ':path': `/3/device/${pathToken}`,
                authorization: `bearer ${providerJwt}`,
                'apns-topic': bundleId,
                'apns-push-type': 'alert',
                'apns-priority': '10',
                'content-type': 'application/json',
              });

              let status = 0;
              let apnsReasonBody = '';
              req.on('response', (headers) => {
                status = Number(headers[':status'] ?? 0);
              });
              req.setEncoding('utf8');
              req.on('data', (chunk: string) => {
                apnsReasonBody += chunk;
              });
              req.on('end', () => {
                result.set(rawToken, status);
                if (status !== 200 && apnsReasonBody.trim()) {
                  this.logger.warn(
                    `APNs HTTP ${status} appleReply=${apnsReasonBody.trim().slice(0, 500)}`,
                  );
                }
                resolve();
              });
              req.on('error', (err) => {
                this.logger.warn(`APNs stream error: ${err?.message ?? err}`);
                result.set(rawToken, 0);
                resolve();
              });
              req.end(jsonBody);
            }),
        ),
      );
    } finally {
      client.close();
    }

    return result;
  }
}
