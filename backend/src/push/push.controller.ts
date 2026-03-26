import {
  Body,
  Controller,
  Delete,
  Logger,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard, type JwtPayload } from '../auth/jwt-auth.guard';
import { PushService } from './push.service';
import { RegisterPushDeviceDto } from './dto/register-push-device.dto';

@Controller('push')
export class PushController {
  private readonly logger = new Logger(PushController.name);

  constructor(private readonly push: PushService) {}

  @Post('devices')
  @UseGuards(JwtAuthGuard)
  async registerDevice(
    @Req() req: Request & { user: JwtPayload },
    @Body() body: RegisterPushDeviceDto,
  ): Promise<{ ok: true }> {
    /** Если 401 — сюда не попадём: смотри клиент [push-flow] step 16 и валидность JWT. */
    this.logger.log(
      `[push-device] authorized POST /push/devices sub=…${req.user.sub.slice(-8)}`,
    );
    await this.push.register(req.user.sub, body);
    return { ok: true };
  }

  @Delete('devices')
  @UseGuards(JwtAuthGuard)
  async unregisterDevice(
    @Req() req: Request & { user: JwtPayload },
    @Body() body: { token?: string },
  ): Promise<{ ok: true }> {
    await this.push.unregister(req.user.sub, body?.token ?? '');
    return { ok: true };
  }
}
