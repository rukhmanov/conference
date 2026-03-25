import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'node:fs';
import * as http2 from 'node:http2';
import * as jwt from 'jsonwebtoken';

/** Отправка alert-пушей через Apple Push Notification service (HTTP/2). */
@Injectable()
export class ApnsSenderService {
  private readonly logger = new Logger(ApnsSenderService.name);
  private cachedProviderJwt: string | null = null;
  private cachedProviderJwtUntil = 0;

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    return (
      !!this.getPrivateKeyPem() &&
      !!this.config.get<string>('APNS_KEY_ID')?.trim() &&
      !!this.config.get<string>('APNS_TEAM_ID')?.trim() &&
      !!this.config.get<string>('APNS_BUNDLE_ID')?.trim()
    );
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
   * Отправить одно и то же уведомление нескольким токенам.
   * Возвращает map token → HTTP status (200, 410, …).
   */
  async sendToDevices(
    deviceTokens: string[],
    alert: { title: string; body: string },
    rootCustomFields: Record<string, string>,
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (!deviceTokens.length || !this.isConfigured()) return result;

    const host = this.apnsHost();
    const bundleId = this.config.get<string>('APNS_BUNDLE_ID')!.trim();
    const bodyObj = {
      aps: {
        alert: { title: alert.title, body: alert.body },
        sound: 'default',
      },
      ...rootCustomFields,
    };
    const jsonBody = JSON.stringify(bodyObj);

    const client = http2.connect(`https://${host}`);
    const providerJwt = this.getProviderJwt();

    try {
      await Promise.all(
        deviceTokens.map(
          (rawToken) =>
            new Promise<void>((resolve) => {
              const pathToken = this.normalizeDeviceToken(rawToken);
              if (!pathToken) {
                result.set(rawToken, 400);
                resolve();
                return;
              }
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
              req.on('response', (headers) => {
                status = Number(headers[':status'] ?? 0);
              });
              req.setEncoding('utf8');
              req.on('data', () => {});
              req.on('end', () => {
                result.set(rawToken, status);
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
