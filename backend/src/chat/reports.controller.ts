import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard, JwtPayload } from '../auth/jwt-auth.guard';
import { ReportService, type CreateReportDto } from './report.service';

function toResponse(r: {
  id: string;
  targetType: string;
  groupId: string | null;
  groupNameSnapshot: string | null;
  reportedUserId: string | null;
  reportedUsername: string | null;
  reportedDisplayName: string | null;
  messageId: string | null;
  conversationId: string | null;
  reason: string;
  details: string | null;
  status: string;
  createdAt: Date;
}) {
  return {
    id: r.id,
    targetType: r.targetType,
    groupId: r.groupId,
    groupNameSnapshot: r.groupNameSnapshot,
    reportedUserId: r.reportedUserId,
    reportedUsername: r.reportedUsername,
    reportedDisplayName: r.reportedDisplayName,
    messageId: r.messageId,
    conversationId: r.conversationId,
    reason: r.reason,
    details: r.details,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
  };
}

@Controller('reports')
@UseGuards(JwtAuthGuard)
export class ReportsController {
  constructor(private readonly reports: ReportService) {}

  @Post()
  async create(
    @Req() req: Request & { user: JwtPayload },
    @Body() body: CreateReportDto,
  ) {
    const row = await this.reports.create(req.user.sub, body);
    return toResponse(row);
  }

  @Get('my')
  async my(
    @Req() req: Request & { user: JwtPayload },
    @Query('limit') limitStr?: string,
    @Query('tab') tabStr?: string,
    @Query('cursor') cursor?: string,
  ) {
    const parsed = parseInt(limitStr ?? '30', 10);
    const limit = Number.isFinite(parsed)
      ? Math.min(Math.max(parsed, 1), 100)
      : 30;
    const tab: 'active' | 'history' =
      tabStr === 'history' ? 'history' : 'active';
    const { items, nextCursor } = await this.reports.listForReporterPage(
      req.user.sub,
      { limit, tab, cursor: cursor?.trim() || undefined },
    );
    return {
      items: items.map(toResponse),
      nextCursor,
    };
  }
}
