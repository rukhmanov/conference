import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Group } from './entities/group.entity';
import { GroupMember } from './entities/group-member.entity';
import { User } from './entities/user.entity';
import { Conversation } from './entities/conversation.entity';
import { ConversationParticipant } from './entities/conversation-participant.entity';
import { VideoRoom } from './entities/video-room.entity';
import { VideoRoomJoinToken } from './entities/video-room-join-token.entity';
import { generateInviteToken } from './entities/group.entity';
import { MessageService } from './message.service';

@Injectable()
export class GroupService {
  constructor(
    @InjectRepository(Group) private readonly groupRepo: Repository<Group>,
    @InjectRepository(GroupMember)
    private readonly memberRepo: Repository<GroupMember>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(Conversation)
    private readonly convoRepo: Repository<Conversation>,
    @InjectRepository(ConversationParticipant)
    private readonly convoPartRepo: Repository<ConversationParticipant>,
    @InjectRepository(VideoRoom)
    private readonly videoRoomRepo: Repository<VideoRoom>,
    @InjectRepository(VideoRoomJoinToken)
    private readonly joinTokenRepo: Repository<VideoRoomJoinToken>,
    private readonly messages: MessageService,
  ) {}

  async listMyGroups(userId: string): Promise<Group[]> {
    const rows = await this.memberRepo.find({
      where: { userId },
      order: { joinedAt: 'DESC' },
      take: 200,
    });
    const ids = rows.map((r) => r.groupId);
    if (!ids.length) return [];
    return this.groupRepo.findBy({ id: In(ids) });
  }

  private async ensureMember(
    groupId: string,
    userId: string,
  ): Promise<GroupMember> {
    const m = await this.memberRepo.findOne({ where: { groupId, userId } });
    if (!m) throw new ForbiddenException('Not a member');
    return m;
  }

  private async ensureAdmin(groupId: string, userId: string): Promise<void> {
    const m = await this.ensureMember(groupId, userId);
    if (m.role !== 'admin') throw new ForbiddenException('Admin role required');
  }

  async getGroup(
    groupId: string,
    userId: string,
  ): Promise<{
    group: Group;
    members: GroupMember[];
    users: User[];
    conversationId: string | null;
  }> {
    await this.ensureMember(groupId, userId);
    const group = await this.groupRepo.findOne({ where: { id: groupId } });
    if (!group) throw new NotFoundException('Group not found');
    const members = await this.memberRepo.find({ where: { groupId } });
    const userIds = members.map((m) => m.userId);
    const users = userIds.length
      ? await this.userRepo.findBy({ id: In(userIds) })
      : [];
    const convo = await this.convoRepo.findOne({
      where: { type: 'group', groupId },
    });
    return { group, members, users, conversationId: convo?.id ?? null };
  }

  async createGroup(
    createdById: string,
    name: string,
    memberIds?: string[],
  ): Promise<{ group: Group; conversation: Conversation }> {
    const title = name?.trim();
    if (!title) throw new BadRequestException('name is required');

    const uniqueMemberIds = Array.from(
      new Set([
        createdById,
        ...(memberIds ?? []).map((x) => x.trim()).filter(Boolean),
      ]),
    );

    const usersCount = await this.userRepo.count({
      where: { id: In(uniqueMemberIds) },
    });
    if (usersCount !== uniqueMemberIds.length) {
      throw new BadRequestException(
        'Some users do not exist (sync users first)',
      );
    }

    const group = await this.groupRepo.save(
      this.groupRepo.create({
        name: title,
        avatarUrl: null,
        createdById,
        inviteToken: generateInviteToken(),
      }),
    );

    await this.memberRepo.save(
      uniqueMemberIds.map((uid) =>
        this.memberRepo.create({
          groupId: group.id,
          userId: uid,
          role: uid === createdById ? 'admin' : 'member',
        }),
      ),
    );

    const conversation = await this.convoRepo.save(
      this.convoRepo.create({
        type: 'group',
        groupId: group.id,
        userAId: null,
        userBId: null,
      }),
    );

    await this.convoPartRepo.save(
      uniqueMemberIds.map((uid) =>
        this.convoPartRepo.create({
          conversationId: conversation.id,
          userId: uid,
          lastReadSeq: null,
          lastReadAt: null,
        }),
      ),
    );

    return { group, conversation };
  }

  async addMember(
    groupId: string,
    currentUserId: string,
    newUserId: string,
  ): Promise<void> {
    await this.ensureAdmin(groupId, currentUserId);
    const uid = newUserId?.trim();
    if (!uid) throw new BadRequestException('userId is required');
    const exists = await this.userRepo.exist({ where: { id: uid } });
    if (!exists) throw new NotFoundException('User not found');

    await this.memberRepo.save(
      this.memberRepo.create({ groupId, userId: uid, role: 'member' }),
    );

    const convo = await this.convoRepo.findOne({
      where: { type: 'group', groupId },
    });
    if (convo) {
      await this.convoPartRepo.save(
        this.convoPartRepo.create({
          conversationId: convo.id,
          userId: uid,
          lastReadSeq: null,
          lastReadAt: null,
        }),
      );
    }
  }

  async removeMember(
    groupId: string,
    currentUserId: string,
    targetUserId: string,
  ): Promise<{ groupDeleted: boolean }> {
    const target = targetUserId?.trim();
    if (!target) throw new BadRequestException('userId is required');

    if (target !== currentUserId) {
      await this.ensureAdmin(groupId, currentUserId);
    } else {
      await this.ensureMember(groupId, currentUserId);
    }

    await this.memberRepo.delete({ groupId, userId: target });
    const convo = await this.convoRepo.findOne({
      where: { type: 'group', groupId },
    });
    if (convo) {
      await this.convoPartRepo.delete({
        conversationId: convo.id,
        userId: target,
      });
    }

    const remaining = await this.memberRepo.count({ where: { groupId } });
    if (remaining === 0) {
      await this.eraseGroupById(groupId);
      return { groupDeleted: true };
    }
    return { groupDeleted: false };
  }

  /** Вступить в группу по ссылке-приглашению (токен). */
  async joinByInviteToken(
    userId: string,
    inviteToken: string,
  ): Promise<{ groupId: string; conversationId: string }> {
    const token = inviteToken?.trim();
    if (!token) throw new BadRequestException('inviteToken is required');

    const group = await this.groupRepo.findOne({
      where: { inviteToken: token },
    });
    if (!group) throw new NotFoundException('Invite link invalid or expired');

    const existing = await this.memberRepo.findOne({
      where: { groupId: group.id, userId },
    });
    if (existing) {
      const convo = await this.convoRepo.findOne({
        where: { type: 'group', groupId: group.id },
      });
      return { groupId: group.id, conversationId: convo!.id };
    }

    await this.memberRepo.save(
      this.memberRepo.create({ groupId: group.id, userId, role: 'member' }),
    );

    const convo = await this.convoRepo.findOne({
      where: { type: 'group', groupId: group.id },
    });
    if (!convo) throw new NotFoundException('Conversation not found');

    await this.convoPartRepo.save(
      this.convoPartRepo.create({
        conversationId: convo.id,
        userId,
        lastReadSeq: null,
        lastReadAt: null,
      }),
    );

    return { groupId: group.id, conversationId: convo.id };
  }

  /** Переименовать группу. Только админ. */
  async updateName(
    groupId: string,
    userId: string,
    name: string,
  ): Promise<void> {
    await this.ensureAdmin(groupId, userId);
    const title = name?.trim();
    if (!title) throw new BadRequestException('name is required');
    await this.groupRepo.update({ id: groupId }, { name: title });
  }

  /**
   * Полностью удалить группу, чат и сообщения (0 участников или вызов из deleteGroup).
   * Не проверяет роль — только для внутренних сценариев и после ensureAdmin в deleteGroup.
   */
  private async eraseGroupById(groupId: string): Promise<boolean> {
    const convo = await this.convoRepo.findOne({
      where: { type: 'group', groupId },
    });
    if (convo) {
      await this.messages.deleteAllMessagesForConversation(convo.id);
      const room = await this.videoRoomRepo.findOne({
        where: { conversationId: convo.id },
      });
      if (room) {
        await this.joinTokenRepo.delete({ roomName: room.livekitRoomName });
        await this.videoRoomRepo.delete({ id: room.id });
      }
      await this.convoPartRepo.delete({ conversationId: convo.id });
      await this.convoRepo.delete({ id: convo.id });
    }
    await this.memberRepo.delete({ groupId });
    const res = await this.groupRepo.delete({ id: groupId });
    return !!res.affected;
  }

  /** Удалить группу, переписку и сообщения. Только админ группы. */
  async deleteGroup(groupId: string, userId: string): Promise<void> {
    await this.ensureAdmin(groupId, userId);
    const ok = await this.eraseGroupById(groupId);
    if (!ok) throw new NotFoundException('Group not found');
  }

  /** Обновить ссылку-приглашение (старая перестаёт работать). Только админ. */
  async regenerateInviteToken(
    groupId: string,
    userId: string,
  ): Promise<string> {
    await this.ensureAdmin(groupId, userId);
    const group = await this.groupRepo.findOne({ where: { id: groupId } });
    if (!group) throw new NotFoundException('Group not found');

    const newToken = generateInviteToken();
    await this.groupRepo.update({ id: groupId }, { inviteToken: newToken });
    return newToken;
  }
}
