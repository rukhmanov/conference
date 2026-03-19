import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard, JwtPayload } from '../auth/jwt-auth.guard';
import { GroupService } from './group.service';

@Controller('groups')
@UseGuards(JwtAuthGuard)
export class GroupsController {
  constructor(private readonly groups: GroupService) {}

  @Get()
  async list(@Req() req: Request & { user: JwtPayload }) {
    const rows = await this.groups.listMyGroups(req.user.sub);
    return rows.map((g) => ({
      id: g.id,
      name: g.name,
      avatarUrl: g.avatarUrl,
      createdById: g.createdById,
      createdAt: g.createdAt,
      updatedAt: g.updatedAt,
      inviteToken: g.inviteToken ?? null,
    }));
  }

  @Post()
  async create(
    @Req() req: Request & { user: JwtPayload },
    @Body() body: { name?: string; memberIds?: string[] },
  ) {
    const { group, conversation } = await this.groups.createGroup(
      req.user.sub,
      body?.name ?? '',
      body?.memberIds ?? [],
    );
    return {
      group: { id: group.id, name: group.name, avatarUrl: group.avatarUrl },
      conversationId: conversation.id,
    };
  }

  @Post('join-invite')
  async joinByInvite(
    @Req() req: Request & { user: JwtPayload },
    @Body() body: { inviteToken?: string },
  ) {
    const { groupId, conversationId } = await this.groups.joinByInviteToken(
      req.user.sub,
      body?.inviteToken ?? '',
    );
    return { groupId, conversationId };
  }

  @Get(':id')
  async get(
    @Req() req: Request & { user: JwtPayload },
    @Param('id') id: string,
  ) {
    const { group, members, users, conversationId } =
      await this.groups.getGroup(id, req.user.sub);
    const userById = new Map(users.map((u) => [u.id, u]));
    return {
      id: group.id,
      name: group.name,
      avatarUrl: group.avatarUrl,
      createdById: group.createdById,
      conversationId,
      inviteToken: group.inviteToken ?? null,
      members: members.map((m) => ({
        userId: m.userId,
        role: m.role,
        joinedAt: m.joinedAt,
        user: (() => {
          const u = userById.get(m.userId);
          return u
            ? {
                id: u.id,
                email: u.email,
                displayName: u.displayName,
                avatarUrl: u.avatarUrl,
                username: u.username,
              }
            : null;
        })(),
      })),
    };
  }

  @Patch(':id')
  async update(
    @Req() req: Request & { user: JwtPayload },
    @Param('id') id: string,
    @Body() body: { name?: string },
  ) {
    await this.groups.updateName(id, req.user.sub, body?.name ?? '');
    return { ok: true };
  }

  @Delete(':id')
  async delete(
    @Req() req: Request & { user: JwtPayload },
    @Param('id') id: string,
  ) {
    await this.groups.deleteGroup(id, req.user.sub);
    return { ok: true };
  }

  @Post(':id/members')
  async addMember(
    @Req() req: Request & { user: JwtPayload },
    @Param('id') id: string,
    @Body() body: { userId?: string },
  ) {
    await this.groups.addMember(id, req.user.sub, body?.userId ?? '');
    return { ok: true };
  }

  @Delete(':id/members/:userId')
  async removeMember(
    @Req() req: Request & { user: JwtPayload },
    @Param('id') id: string,
    @Param('userId') userId: string,
  ) {
    const { groupDeleted } = await this.groups.removeMember(
      id,
      req.user.sub,
      userId,
    );
    return { ok: true as const, groupDeleted };
  }

  @Post(':id/regenerate-invite')
  async regenerateInvite(
    @Req() req: Request & { user: JwtPayload },
    @Param('id') id: string,
  ) {
    const inviteToken = await this.groups.regenerateInviteToken(
      id,
      req.user.sub,
    );
    return { inviteToken };
  }
}
