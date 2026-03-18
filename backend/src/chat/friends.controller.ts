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

@Controller('friends')
@UseGuards(JwtAuthGuard)
export class FriendsController {
  constructor(private readonly friendships: FriendshipService) {}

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
      },
    }));
  }

  @Post('request')
  async request(
    @Req() req: Request & { user: JwtPayload },
    @Body() body: { friendId?: string },
  ) {
    const row = await this.friendships.request(
      req.user.sub,
      body?.friendId ?? '',
    );
    return { id: row.id, status: row.status };
  }

  @Post('accept')
  async accept(
    @Req() req: Request & { user: JwtPayload },
    @Body() body: { friendId?: string },
  ) {
    const row = await this.friendships.accept(
      req.user.sub,
      body?.friendId ?? '',
    );
    return { id: row.id, status: row.status };
  }

  @Delete(':friendId')
  async remove(
    @Req() req: Request & { user: JwtPayload },
    @Param('friendId') friendId: string,
  ) {
    await this.friendships.remove(req.user.sub, friendId);
    return { ok: true };
  }
}
