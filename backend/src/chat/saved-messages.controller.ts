import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard, JwtPayload } from '../auth/jwt-auth.guard';
import { SavedMessageService } from './saved-message.service';

@Controller('saved-messages')
@UseGuards(JwtAuthGuard)
export class SavedMessagesController {
  constructor(private readonly saved: SavedMessageService) {}

  @Get()
  async list(
    @Req() req: Request & { user: JwtPayload },
    @Query('limit') limitRaw?: string,
  ) {
    const limit =
      limitRaw != null && limitRaw !== ''
        ? Number.parseInt(limitRaw, 10)
        : undefined;
    return this.saved.listSaved(req.user.sub, limit);
  }

  @Get('by-message/:messageId')
  async status(
    @Req() req: Request & { user: JwtPayload },
    @Param('messageId') messageId: string,
  ) {
    const saved = await this.saved.isSaved(req.user.sub, messageId);
    return { saved };
  }

  @Post()
  async save(
    @Req() req: Request & { user: JwtPayload },
    @Body() body: { messageId?: string },
  ) {
    const id = (body?.messageId ?? '').trim();
    if (!id) throw new BadRequestException('messageId is required');
    return this.saved.saveMessage(req.user.sub, id);
  }

  @Delete(':messageId')
  async unsave(
    @Req() req: Request & { user: JwtPayload },
    @Param('messageId') messageId: string,
  ) {
    await this.saved.unsaveMessage(req.user.sub, messageId);
    return { ok: true as const };
  }
}
