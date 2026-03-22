import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard, JwtPayload } from '../auth/jwt-auth.guard';
import { FriendshipService } from './friendship.service';
import { ConversationService } from './conversation.service';
import { ChatGateway } from './chat.gateway';

@Controller('friends')
@UseGuards(JwtAuthGuard)
export class FriendsController {
  constructor(
    private readonly friendships: FriendshipService,
    private readonly conversations: ConversationService,
    private readonly chatGateway: ChatGateway,
  ) {}

  @Get()
  async list(@Req() req: Request & { user: JwtPayload }) {
    const users = await this.friendships.listFriends(req.user.sub);
    return users.map((u) => ({
      id: u.id,
      email: u.email,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
    }));
  }

  @Get('requests')
  async requests(@Req() req: Request & { user: JwtPayload }) {
    const rows = await this.friendships.listIncomingRequests(req.user.sub);
    return rows.map((r) => ({
      friendshipId: r.friendshipId,
      from: {
        id: r.from.id,
        email: r.from.email,
        displayName: r.from.displayName,
        avatarUrl: r.from.avatarUrl,
        username: r.from.username ?? null,
      },
    }));
  }

  @Get('sent-requests')
  async sentRequests(@Req() req: Request & { user: JwtPayload }) {
    const rows = await this.friendships.listOutgoingRequests(req.user.sub);
    return rows.map((r) => ({
      friendshipId: r.friendshipId,
      to: {
        id: r.to.id,
        email: r.to.email,
        displayName: r.to.displayName,
        avatarUrl: r.to.avatarUrl,
        username: r.to.username ?? null,
      },
    }));
  }

  @Post('request')
  async request(
    @Req() req: Request & { user: JwtPayload },
    @Body() body: { friendId?: string },
  ) {
    const friendId = (body?.friendId ?? '').trim();
    const row = await this.friendships.request(req.user.sub, friendId);
    if (friendId) {
      await this.chatGateway.notifyContactsSyncForPair(req.user.sub, friendId);
    }
    return { id: row.id, status: row.status };
  }

  @Post('accept')
  async accept(
    @Req() req: Request & { user: JwtPayload },
    @Body() body: { friendId?: string },
  ) {
    const friendId = (body?.friendId ?? '').trim();
    const row = await this.friendships.accept(req.user.sub, friendId);
    if (friendId) {
      await this.chatGateway.notifyContactsSyncForPair(req.user.sub, friendId);
    }
    return { id: row.id, status: row.status };
  }

  @Post('decline')
  async decline(
    @Req() req: Request & { user: JwtPayload },
    @Body() body: { friendId?: string },
  ) {
    const friendId = (body?.friendId ?? '').trim();
    await this.friendships.declineRequest(req.user.sub, friendId);
    if (friendId) {
      await this.chatGateway.notifyContactsSyncForPair(req.user.sub, friendId);
    }
    return { ok: true };
  }

  @Post('revoke')
  async revoke(
    @Req() req: Request & { user: JwtPayload },
    @Body() body: { friendId?: string },
  ) {
    const friendId = (body?.friendId ?? '').trim();
    await this.friendships.revokeRequest(req.user.sub, friendId);
    if (friendId) {
      await this.chatGateway.notifyContactsSyncForPair(req.user.sub, friendId);
    }
    return { ok: true };
  }

  @Delete(':friendId')
  async remove(
    @Req() req: Request & { user: JwtPayload },
    @Param('friendId') friendId: string,
  ) {
    const other = decodeURIComponent(friendId).trim();
    await this.friendships.remove(req.user.sub, other);
    if (other) {
      await this.chatGateway.notifyContactsSyncForPair(req.user.sub, other);
    }
    return { ok: true };
  }

  @Post('block')
  async block(
    @Req() req: Request & { user: JwtPayload },
    @Body() body: { friendId?: string },
  ) {
    const friendId = (body?.friendId ?? '').trim();
    const row = await this.friendships.block(req.user.sub, friendId);
    const conversationId = friendId
      ? await this.conversations.findDirectConversationIdBetween(
          req.user.sub,
          friendId,
        )
      : null;
    if (friendId) {
      this.chatGateway.emitFriendshipBlocked(friendId, {
        blockedByUserId: req.user.sub,
        conversationId,
      });
      await this.chatGateway.notifyContactsSyncForPair(req.user.sub, friendId);
    }
    return { id: row.id, status: row.status };
  }

  @Post('unblock')
  async unblock(
    @Req() req: Request & { user: JwtPayload },
    @Body() body: { friendId?: string },
  ) {
    const friendId = (body?.friendId ?? '').trim();
    await this.friendships.unblock(req.user.sub, friendId);
    const conversationId = friendId
      ? await this.conversations.findDirectConversationIdBetween(
          req.user.sub,
          friendId,
        )
      : null;
    if (friendId) {
      this.chatGateway.emitFriendshipUnblocked(friendId, {
        unblockedByUserId: req.user.sub,
        conversationId,
      });
      await this.chatGateway.notifyContactsSyncForPair(req.user.sub, friendId);
    }
    return { ok: true };
  }
}
