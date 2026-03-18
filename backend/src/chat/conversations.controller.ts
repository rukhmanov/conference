import { Controller, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard, JwtPayload } from '../auth/jwt-auth.guard';
import { RoomLinkService } from './room-link.service';

@Controller('conversations')
@UseGuards(JwtAuthGuard)
export class ConversationsController {
  constructor(private readonly roomLinks: RoomLinkService) {}

  @Post(':id/room')
  async room(
    @Req() req: Request & { user: JwtPayload },
    @Param('id') id: string,
  ) {
    return this.roomLinks.createOrGetJoinLink({
      conversationId: id,
      userId: req.user.sub,
    });
  }
}
