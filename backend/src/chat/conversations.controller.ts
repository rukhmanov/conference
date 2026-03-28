import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard, JwtPayload } from '../auth/jwt-auth.guard';
import { ConversationService } from './conversation.service';
import { RoomLinkService } from './room-link.service';
import { ConversationDraftService } from './conversation-draft.service';

@Controller('conversations')
@UseGuards(JwtAuthGuard)
export class ConversationsController {
  constructor(
    private readonly roomLinks: RoomLinkService,
    private readonly conversations: ConversationService,
    private readonly drafts: ConversationDraftService,
  ) {}

  @Get(':id/draft')
  async getDraft(
    @Req() req: Request & { user: JwtPayload },
    @Param('id') id: string,
  ) {
    const r = await this.drafts.getDraft(id, req.user.sub);
    return { text: r.text, updatedAt: r.updatedAt.toISOString() };
  }

  @Put(':id/draft')
  async putDraft(
    @Req() req: Request & { user: JwtPayload },
    @Param('id') id: string,
    @Body() body: { text?: string },
  ) {
    const r = await this.drafts.putDraft(id, req.user.sub, body?.text ?? '');
    return { text: r.text, updatedAt: r.updatedAt.toISOString() };
  }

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

  /** Привязка видеокомнаты к чату (livekitRoomName ≠ conversationId). */
  @Get('by-livekit-room/:livekitRoomName')
  async conversationByLivekitRoom(
    @Req() req: Request & { user: JwtPayload },
    @Param('livekitRoomName') livekitRoomName: string,
  ) {
    const conversationId = await this.roomLinks.resolveConversationForParticipant({
      livekitRoomName,
      userId: req.user.sub,
    });
    if (!conversationId) {
      throw new NotFoundException('Комната не привязана к чату или нет доступа');
    }
    return { conversationId };
  }
}
