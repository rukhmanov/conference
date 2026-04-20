import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  ContentReport,
  type ContentReportReason,
  type ContentReportTargetType,
} from './entities/content-report.entity';
import { User } from './entities/user.entity';
import { Message } from './entities/message.entity';
import { ConversationParticipant } from './entities/conversation-participant.entity';
import { Conversation } from './entities/conversation.entity';
import { GroupMember } from './entities/group-member.entity';
import { Group } from './entities/group.entity';

const ALLOWED_REASONS = new Set<ContentReportReason>([
  'spam',
  'fake',
  'violence',
  'pornography',
  'child_pornography',
  'copyright',
  'personal_data',
  'drugs',
  'other',
]);

const MAX_DETAILS = 2000;

export interface CreateReportDto {
  targetType: ContentReportTargetType;
  groupId: string;
  conversationId?: string | null;
  messageId?: string | null;
  reason: string;
  details?: string | null;
}

@Injectable()
export class ReportService {
  constructor(
    @InjectRepository(ContentReport)
    private readonly reportRepo: Repository<ContentReport>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(Message)
    private readonly msgRepo: Repository<Message>,
    @InjectRepository(ConversationParticipant)
    private readonly partRepo: Repository<ConversationParticipant>,
    @InjectRepository(Conversation)
    private readonly convoRepo: Repository<Conversation>,
    @InjectRepository(GroupMember)
    private readonly groupMemberRepo: Repository<GroupMember>,
    @InjectRepository(Group)
    private readonly groupRepo: Repository<Group>,
  ) {}

  private normalizeDetails(raw: string | null | undefined): string | null {
    const t = (raw ?? '').trim();
    if (!t) return null;
    if (t.length > MAX_DETAILS) {
      throw new BadRequestException(`details: max ${MAX_DETAILS} characters`);
    }
    return t;
  }

  private async ensureGroupMember(
    groupId: string,
    userId: string,
  ): Promise<void> {
    const ok = await this.groupMemberRepo.exist({ where: { groupId, userId } });
    if (!ok) throw new ForbiddenException('Not a member of this group');
  }

  async create(
    reporterId: string,
    dto: CreateReportDto,
  ): Promise<ContentReport> {
    const targetType = dto.targetType;
    if (targetType !== 'group' && targetType !== 'message') {
      throw new BadRequestException('targetType must be group or message');
    }

    const groupId = (dto.groupId ?? '').trim();
    if (!groupId) throw new BadRequestException('groupId is required');

    const reason = dto.reason as ContentReportReason;
    if (!ALLOWED_REASONS.has(reason)) {
      throw new BadRequestException('Invalid reason');
    }

    const details = this.normalizeDetails(dto.details ?? null);

    await this.ensureGroupMember(groupId, reporterId);

    const group = await this.groupRepo.findOne({ where: { id: groupId } });
    if (!group) throw new NotFoundException('Group not found');

    const convo = await this.convoRepo.findOne({
      where: { type: 'group', groupId },
    });
    const conversationId = convo?.id ?? null;

    if (targetType === 'group') {
      if (dto.messageId || dto.conversationId) {
        throw new BadRequestException(
          'messageId and conversationId must be empty for group report',
        );
      }
      const row = this.reportRepo.create({
        reporterId,
        targetType: 'group',
        groupId,
        groupNameSnapshot: group.name,
        conversationId,
        messageId: null,
        reportedUserId: null,
        reportedUsername: null,
        reportedDisplayName: null,
        reason,
        details,
        status: 'pending',
      });
      return this.reportRepo.save(row);
    }

    const mid = (dto.messageId ?? '').trim();
    const cid = (dto.conversationId ?? '').trim();
    if (!mid || !cid) {
      throw new BadRequestException(
        'messageId and conversationId required for message report',
      );
    }

    if (convo && cid !== convo.id) {
      throw new BadRequestException('conversationId does not match group chat');
    }

    const participant = await this.partRepo.findOne({
      where: { conversationId: cid, userId: reporterId },
    });
    if (!participant) {
      throw new ForbiddenException(
        'You are not a participant of this conversation',
      );
    }

    const convoRow = await this.convoRepo.findOne({ where: { id: cid } });
    if (
      !convoRow ||
      convoRow.type !== 'group' ||
      convoRow.groupId !== groupId
    ) {
      throw new BadRequestException('Not a group conversation for this group');
    }

    const msg = await this.msgRepo.findOne({
      where: { id: mid, conversationId: cid },
      select: ['id', 'conversationId', 'senderId'],
    });
    if (!msg) throw new NotFoundException('Message not found');

    if (msg.senderId === reporterId) {
      throw new BadRequestException('Cannot report your own message');
    }

    const sender = await this.userRepo.findOne({ where: { id: msg.senderId } });
    if (!sender) throw new NotFoundException('Sender not found');

    const row = this.reportRepo.create({
      reporterId,
      targetType: 'message',
      groupId,
      groupNameSnapshot: group.name,
      conversationId: cid,
      messageId: msg.id,
      reportedUserId: sender.id,
      reportedUsername: sender.username ?? null,
      reportedDisplayName: sender.displayName ?? null,
      reason,
      details,
      status: 'pending',
    });
    return this.reportRepo.save(row);
  }

  /**
   * Постраничная выдача жалоб репортёра: вкладка «активные» (только pending) или «история».
   * Курсор — base64url(JSON { t: ISO дата, i: id }) последней записи на предыдущей странице.
   */
  async listForReporterPage(
    reporterId: string,
    opts: {
      limit: number;
      tab: 'active' | 'history';
      cursor?: string | null;
    },
  ): Promise<{ items: ContentReport[]; nextCursor: string | null }> {
    const limit = Math.min(Math.max(opts.limit, 1), 100);
    const qb = this.reportRepo
      .createQueryBuilder('r')
      .where('r.reporterId = :uid', { uid: reporterId })
      .orderBy('r.createdAt', 'DESC')
      .addOrderBy('r.id', 'DESC');

    if (opts.tab === 'active') {
      qb.andWhere('r.status = :st', { st: 'pending' });
    } else {
      qb.andWhere('r.status != :st', { st: 'pending' });
    }

    if (opts.cursor?.trim()) {
      const c = this.decodeReportCursor(opts.cursor.trim());
      qb.andWhere(
        '(r.createdAt < :cd OR (r.createdAt = :cd AND r.id < :cid))',
        { cd: c.createdAt, cid: c.id },
      );
    }

    const rows = await qb.take(limit + 1).getMany();
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor =
      hasMore && items.length > 0
        ? this.encodeReportCursor(items[items.length - 1])
        : null;
    return { items, nextCursor };
  }

  private encodeReportCursor(row: ContentReport): string {
    const payload = JSON.stringify({
      t: row.createdAt.toISOString(),
      i: row.id,
    });
    return Buffer.from(payload, 'utf8').toString('base64url');
  }

  private decodeReportCursor(cursor: string): { createdAt: Date; id: string } {
    try {
      const raw = Buffer.from(cursor, 'base64url').toString('utf8');
      const o = JSON.parse(raw) as { t?: string; i?: string };
      if (!o?.t || !o?.i) throw new Error('bad shape');
      return { createdAt: new Date(o.t), id: o.i };
    } catch {
      throw new BadRequestException('Invalid cursor');
    }
  }
}
