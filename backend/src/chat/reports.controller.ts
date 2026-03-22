import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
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
  async my(@Req() req: Request & { user: JwtPayload }) {
    const rows = await this.reports.listForReporter(req.user.sub);
    return rows.map(toResponse);
  }
}
