import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard, JwtPayload } from '../auth/jwt-auth.guard';
import { ConversationService } from './conversation.service';
import { MessageService } from './message.service';
import { RoomLinkService } from './room-link.service';

@Controller('conversations')
@UseGuards(JwtAuthGuard)
export class ConversationsController {
  constructor(
    private readonly conversations: ConversationService,
    private readonly messages: MessageService,
    private readonly roomLinks: RoomLinkService,
  ) {}

  @Get()
  async list(@Req() req: Request & { user: JwtPayload }) {
    return this.conversations.listConversations(req.user.sub);
  }

  @Post('direct')
  async direct(
    @Req() req: Request & { user: JwtPayload },
    @Body() body: { otherUserId?: string },
  ) {
    const convo = await this.conversations.getOrCreateDirect(req.user.sub, body?.otherUserId ?? '');
    return { id: convo.id };
  }

  @Get(':id')
  async get(@Req() req: Request & { user: JwtPayload }, @Param('id') id: string) {
    return this.conversations.getConversation(id, req.user.sub);
  }

  @Get(':id/messages')
  async listMessages(
    @Req() req: Request & { user: JwtPayload },
    @Param('id') id: string,
    @Query('before') before?: string,
    @Query('limit') limit?: string,
  ) {
    const n = limit ? Number(limit) : undefined;
    return this.messages.listMessages({
      conversationId: id,
      userId: req.user.sub,
      beforeId: before,
      limit: Number.isFinite(n) ? n : undefined,
    });
  }

  @Post(':id/messages')
  async sendMessage(
    @Req() req: Request & { user: JwtPayload },
    @Param('id') id: string,
    @Body() body: { content?: string },
  ) {
    return this.messages.sendMessage(id, req.user.sub, body?.content ?? '');
  }

  @Post(':id/room')
  async room(@Req() req: Request & { user: JwtPayload }, @Param('id') id: string) {
    return this.roomLinks.createOrGetJoinLink({ conversationId: id, userId: req.user.sub });
  }
}

