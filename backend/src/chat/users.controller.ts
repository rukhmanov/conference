import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  NotFoundException,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard, JwtPayload } from '../auth/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { UserService } from './user.service';
import type { DirectBlockStatus } from './block-status.util';
import {
  FriendshipService,
  type FriendshipRelation,
} from './friendship.service';

function toMeResponse(user: {
  id: string;
  email: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  username: string | null;
  bio: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    username: user.username,
    bio: user.bio,
    needsRegistration: user.username == null,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

@Controller('users')
export class UsersController {
  constructor(
    private readonly userService: UserService,
    private readonly friendships: FriendshipService,
  ) {}

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async me(@Req() req: Request & { user: JwtPayload }) {
    const user = await this.userService.findById(req.user.sub);
    if (!user) return null;
    return toMeResponse(user);
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  async patchMe(
    @Req() req: Request & { user: JwtPayload },
    @Body('bio') bio?: string | null,
  ) {
    const user = await this.userService.updateBio(req.user.sub, bio);
    return toMeResponse(user);
  }

  @Post('sync')
  @UseGuards(JwtAuthGuard)
  async sync(@Req() req: Request & { user: JwtPayload }) {
    const user = await this.userService.createOrUpdateFromPayload(req.user);
    return toMeResponse(user);
  }

  @Get('check-username')
  @UseGuards(JwtAuthGuard)
  async checkUsername(@Query('username') username?: string) {
    const raw = (username ?? '').trim();
    if (!raw) return { available: false };
    const available = await this.userService.isUsernameAvailable(raw);
    return { available };
  }

  @Post('complete-registration')
  @UseGuards(JwtAuthGuard)
  async completeRegistration(
    @Req() req: Request & { user: JwtPayload },
    @Body('username') username?: string,
  ) {
    const raw = (username ?? '').trim();
    if (!raw) throw new BadRequestException('username обязателен');
    const user = await this.userService.setUsername(req.user.sub, raw);
    return toMeResponse(user);
  }

  /**
   * Профиль по нику. С валидным JWT — маскируем данные, если этот пользователь вас заблокировал;
   * плюс `blockStatus` для кнопок «Заблокировать» / «Разблокировать».
   */
  @Get('by-username/:username')
  @UseGuards(OptionalJwtAuthGuard)
  async getByUsername(
    @Param('username') username: string,
    @Req() req: Request & { user?: JwtPayload },
  ) {
    const user = await this.userService.findByUsername(username);
    if (!user) throw new NotFoundException('Пользователь не найден');
    const viewerId = req.user?.sub ?? null;
    let hide = false;
    let blockStatus: DirectBlockStatus = 'none';
    let friendshipStatus: FriendshipRelation | undefined;
    if (viewerId) {
      hide = await this.friendships.shouldHideProfileFromOwner(
        user.id,
        viewerId,
      );
      blockStatus = await this.friendships.getBlockStatus(viewerId, user.id);
      friendshipStatus = await this.friendships.getFriendshipRelation(
        viewerId,
        user.id,
      );
    }
    // Скрываем фото/био/last seen только если вас заблокировали или взаимно,
    // не когда заблокировали вы сами (`i_blocked` — у вас собеседник остаётся «видимым»).
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      avatarUrl: hide ? null : user.avatarUrl,
      bio: hide ? null : user.bio,
      lastSeenAt:
        hide || !user.lastSeenAt
          ? null
          : new Date(user.lastSeenAt).toISOString(),
      profileRestricted: hide,
      blockStatus,
      friendshipStatus,
    };
  }

  @Get('search')
  @UseGuards(JwtAuthGuard)
  async search(
    @Req() req: Request & { user: JwtPayload },
    @Query('q') q?: string,
  ) {
    void req;
    const query = (q ?? '').trim();
    if (!query) return [];
    const users = await this.userService.searchByQuery(query);
    return users.map((u) => ({
      id: u.id,
      username: u.username,
      email: u.email,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
    }));
  }

  @Delete('me')
  @UseGuards(JwtAuthGuard)
  async deleteAccount(@Req() req: Request & { user: JwtPayload }) {
    await this.userService.deleteAccount(req.user.sub);
  }
}
