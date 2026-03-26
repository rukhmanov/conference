import {
  BadRequestException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { PushDevice } from './entities/push-device.entity';
import { ApnsSenderService } from './apns-sender.service';
import type { RegisterPushDeviceDto } from './dto/register-push-device.dto';

/** Только https — iOS extension качает вложение по этому URL. */
function apnsSenderAvatarUrl(
  raw: string | null | undefined,
): string | undefined {
  if (raw == null) return undefined;
  const u = raw.trim();
  if (!u.startsWith('https://') || u.length > 2048) return undefined;
  try {
    new URL(u);
    return u;
  } catch {
    return undefined;
  }
}

@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private loggedApnsIncomplete = false;

  constructor(
    @InjectRepository(PushDevice)
    private readonly deviceRepo: Repository<PushDevice>,
    private readonly apns: ApnsSenderService,
  ) {}

  async register(userId: string, dto: RegisterPushDeviceDto): Promise<void> {
    const tokenRaw = dto?.token;
    if (typeof tokenRaw !== 'string' || tokenRaw.trim().length < 10) {
      throw new BadRequestException('token required');
    }
    const deviceToken = this.apns.normalizeDeviceToken(tokenRaw);
    if (!deviceToken) {
      throw new BadRequestException('invalid token');
    }
    const platform =
      dto.platform === 'android' ? 'android' : 'ios';

    const existing = await this.deviceRepo.findOne({
      where: { userId, deviceToken },
    });
    if (existing) {
      existing.platform = platform;
      await this.deviceRepo.save(existing);
      return;
    }
    await this.deviceRepo.save(
      this.deviceRepo.create({ userId, deviceToken, platform }),
    );
  }

  async unregister(userId: string, tokenRaw: string): Promise<void> {
    if (typeof tokenRaw !== 'string' || !tokenRaw.trim()) return;
    const deviceToken = this.apns.normalizeDeviceToken(tokenRaw);
    await this.deviceRepo.delete({ userId, deviceToken });
  }

  /**
   * Уведомить получателей о новом сообщении (только iOS / APNs).
   */
  async notifyNewMessage(params: {
    recipientUserIds: string[];
    senderId: string;
    title: string;
    body: string;
    conversationId: string;
    messageId: string;
    badgeByUserId: Map<string, number>;
    senderAvatarUrl?: string | null;
    /** iOS: communication — круг слева (как в «Сообщениях»); attachment — крупное превью под текстом. */
    iosAvatarLayout?: 'communication' | 'attachment';
  }): Promise<void> {
    const {
      recipientUserIds,
      senderId,
      title,
      body,
      conversationId,
      messageId,
      badgeByUserId,
      senderAvatarUrl,
      iosAvatarLayout = 'communication',
    } = params;

    if (!recipientUserIds.length) return;

    if (!this.apns.isConfigured()) {
      if (!this.loggedApnsIncomplete) {
        this.loggedApnsIncomplete = true;
        this.logger.warn(
          'APNs env incomplete — push skipped (APNS_P8 or APNS_P8_PATH, KEY_ID, TEAM_ID, BUNDLE_ID)',
        );
      } else {
        this.logger.debug('APNs env incomplete — push skipped');
      }
      return;
    }

    const devices = await this.deviceRepo.find({
      where: { userId: In(recipientUserIds), platform: 'ios' },
    });
    if (!devices.length) {
      return;
    }

    const imageUrl = apnsSenderAvatarUrl(senderAvatarUrl);
    const custom: Record<string, string> = {
      conversationId,
      messageId,
      senderId,
    };
    if (imageUrl) {
      custom.senderAvatarUrl = imageUrl;
      if (iosAvatarLayout === 'attachment') {
        custom.avatarLayout = 'attachment';
      }
    }

    const deliveries = devices.map((d) => ({
      deviceToken: d.deviceToken,
      alert: { title, body },
      badge: badgeByUserId.get(d.userId) ?? 0,
      rootCustomFields: custom,
    }));

    let statusByToken: Map<string, number>;
    try {
      statusByToken = await this.apns.sendToDevices(deliveries);
    } catch (e) {
      this.logger.warn(
        `APNs send failed: ${e instanceof Error ? e.message : String(e)}`,
      );
      return;
    }

    for (const [rawToken, status] of statusByToken) {
      if (status === 200) continue;
      if (status === 410) {
        const norm = this.apns.normalizeDeviceToken(rawToken);
        await this.deviceRepo.delete({ deviceToken: norm });
        this.logger.warn(`APNs 410 Gone — device token removed`);
        continue;
      }
      this.logger.warn(
        `APNs non-OK status=${status} tokenSuffix=…${rawToken.slice(-8)}`,
      );
    }
  }
}
