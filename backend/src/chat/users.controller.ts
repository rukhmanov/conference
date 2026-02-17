import { Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard, JwtPayload } from '../auth/jwt-auth.guard';
import { UserService } from './user.service';

@Controller('users')
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(private readonly userService: UserService) {}

  @Get('me')
  async me(@Req() req: Request & { user: JwtPayload }) {
    const user = await this.userService.findById(req.user.sub);
    if (!user) {
      return null;
    }
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }

  @Post('sync')
  async sync(@Req() req: Request & { user: JwtPayload }) {
    const user = await this.userService.createOrUpdateFromPayload(req.user);
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }

  @Get('search')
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
      email: u.email,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
    }));
  }
}
