import {
  Body,
  Controller,
  Delete,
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
  constructor(private readonly push: PushService) {}

  @Post('devices')
  @UseGuards(JwtAuthGuard)
  async registerDevice(
    @Req() req: Request & { user: JwtPayload },
    @Body() body: RegisterPushDeviceDto,
  ): Promise<{ ok: true }> {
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
