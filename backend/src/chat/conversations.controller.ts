import { Controller, Delete, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard, JwtPayload } from '../auth/jwt-auth.guard';
import { ConversationService } from './conversation.service';
import { RoomLinkService } from './room-link.service';

@Controller('conversations')
@UseGuards(JwtAuthGuard)
export class ConversationsController {
  constructor(
    private readonly roomLinks: RoomLinkService,
    private readonly conversations: ConversationService,
  ) {}

  @Delete(':id/me')
  async removeSelf(
    @Req() req: Request & { user: JwtPayload },
    @Param('id') id: string,
  ) {
    await this.conversations.removeSelfFromDirectConversation(id, req.user.sub);
    return { ok: true as const };
  }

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
