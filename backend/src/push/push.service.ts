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
    const tokenLen = typeof tokenRaw === 'string' ? tokenRaw.trim().length : 0;
    const platformIn = dto?.platform === 'android' ? 'android' : 'ios';
    this.logger.log(
      `[push-device] POST body ok? tokenLen=${tokenLen} platform=${platformIn} userId=…${userId.slice(-8)}`,
    );

    if (typeof tokenRaw !== 'string' || tokenRaw.trim().length < 10) {
      this.logger.warn(`[push-device] reject: token missing or too short`);
      throw new BadRequestException('token required');
    }
    const deviceToken = this.apns.normalizeDeviceToken(tokenRaw);
    if (!deviceToken) {
      this.logger.warn(`[push-device] reject: normalizeDeviceToken empty`);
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
      this.logger.log(
        `[push-device] DB updated existing row userId=…${userId.slice(-8)} tokenSuffix=…${deviceToken.slice(-8)}`,
      );
      return;
    }
    await this.deviceRepo.save(
      this.deviceRepo.create({ userId, deviceToken, platform }),
    );
    this.logger.log(
      `[push-device] DB inserted userId=…${userId.slice(-8)} platform=${platform} tokenSuffix=…${deviceToken.slice(-8)}`,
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
    title: string;
    body: string;
    conversationId: string;
    messageId: string;
    badgeByUserId: Map<string, number>;
  }): Promise<void> {
    const {
      recipientUserIds,
      title,
      body,
      conversationId,
      messageId,
      badgeByUserId,
    } = params;

    if (!recipientUserIds.length) return;

    if (!this.apns.isConfigured()) {
      if (!this.loggedApnsIncomplete) {
        this.loggedApnsIncomplete = true;
        this.logger.warn(
          `APNs env incomplete — push skipped. Missing or invalid: ${this.apns.getApnsEnvGaps().join(', ')}`,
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
      this.logger.debug(
        `Push skipped: no iOS push_device rows for ${recipientUserIds.length} recipient(s) (user ids: ${recipientUserIds.join(', ')})`,
      );
      return;
    }

    const custom = {
      conversationId,
      messageId,
    };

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

    let ok = 0;
    for (const [rawToken, status] of statusByToken) {
      if (status === 200) {
        ok++;
        continue;
      }
      if (status === 410) {
        const norm = this.apns.normalizeDeviceToken(rawToken);
        await this.deviceRepo.delete({ deviceToken: norm });
        this.logger.warn(`APNs 410 Gone — device token removed`);
        continue;
      }
      this.logger.warn(
        `APNs non-OK status=${status} (${this.apnsNonOkHint(status)}) tokenSuffix=…${rawToken.slice(-8)}`,
      );
    }
    if (ok === deliveries.length) {
      this.logger.debug(`APNs delivered to ${ok} device(s)`);
    }
  }

  /** Краткая подсказка по частым кодам ответа APNs. */
  private apnsNonOkHint(status: number): string {
    if (status === 400) return 'проверьте APNS_PRODUCTION vs тип сборки iOS';
    if (status === 403) return 'topic/ключ Apple';
    if (status === 0) return 'сеть/HTTP2';
    return 'см. таблицу Apple';
  }
}
