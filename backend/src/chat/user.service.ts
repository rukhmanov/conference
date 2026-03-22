import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User, USERNAME_REGEX } from './entities/user.entity';
import { ConversationParticipant } from './entities/conversation-participant.entity';
import { Message } from './entities/message.entity';
import { Friendship } from './entities/friendship.entity';
import { GroupMember } from './entities/group-member.entity';
import { VideoRoomJoinToken } from './entities/video-room-join-token.entity';
import { VideoRoom } from './entities/video-room.entity';
import { Conversation } from './entities/conversation.entity';
import { ContentReport } from './entities/content-report.entity';
import type { JwtPayload } from '../auth/jwt-auth.guard';

const MAX_BIO_LENGTH = 2000;

@Injectable()
export class UserService {
  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(ConversationParticipant)
    private readonly partRepo: Repository<ConversationParticipant>,
    @InjectRepository(Message)
    private readonly msgRepo: Repository<Message>,
    @InjectRepository(Friendship)
    private readonly friendshipRepo: Repository<Friendship>,
    @InjectRepository(GroupMember)
    private readonly groupMemberRepo: Repository<GroupMember>,
    @InjectRepository(VideoRoomJoinToken)
    private readonly joinTokenRepo: Repository<VideoRoomJoinToken>,
    @InjectRepository(VideoRoom)
    private readonly videoRoomRepo: Repository<VideoRoom>,
    @InjectRepository(Conversation)
    private readonly convoRepo: Repository<Conversation>,
    @InjectRepository(ContentReport)
    private readonly contentReportRepo: Repository<ContentReport>,
  ) {}

  async findById(id: string): Promise<User | null> {
    return this.userRepo.findOne({ where: { id } });
  }

  /**
   * Зафиксировать «был в сети» при полном отключении от чата (нет активных сокетов).
   * Возвращает ISO-время записи.
   */
  async recordLastSeenAt(userId: string): Promise<string> {
    const at = new Date();
    await this.userRepo.update({ id: userId }, { lastSeenAt: at });
    return at.toISOString();
  }

  async findByUsername(username: string): Promise<User | null> {
    const normalized = username.trim().toLowerCase();
    if (!normalized) return null;
    return this.userRepo.findOne({ where: { username: normalized } });
  }

  /** Проверка доступности никнейма (формат + уникальность). Регистр не учитывается. */
  async isUsernameAvailable(username: string): Promise<boolean> {
    const raw = username.trim().toLowerCase();
    if (!USERNAME_REGEX.test(raw)) return false;
    const existing = await this.userRepo.findOne({ where: { username: raw } });
    return !existing;
  }

  /**
   * Установить никнейм один раз (только если у пользователя ещё нет username).
   * Нельзя изменить после установки.
   */
  async updateBio(userId: string, bio: string | null | undefined): Promise<User> {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('Пользователь не найден');
    if (bio === undefined) return user;
    const s = bio == null ? '' : String(bio).trim();
    if (s.length > MAX_BIO_LENGTH) {
      throw new BadRequestException(`Не более ${MAX_BIO_LENGTH} символов`);
    }
    user.bio = s.length ? s : null;
    return this.userRepo.save(user);
  }

  async setUsername(userId: string, username: string): Promise<User> {
    const raw = username.trim().toLowerCase();
    if (!USERNAME_REGEX.test(raw)) {
      throw new BadRequestException(
        'Никнейм: только латинские буквы, цифры и подчёркивание, от 5 до 32 символов',
      );
    }
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new BadRequestException('Пользователь не найден');
    if (user.username) {
      throw new BadRequestException(
        'Никнейм уже задан и не может быть изменён',
      );
    }
    const existing = await this.userRepo.findOne({ where: { username: raw } });
    if (existing) throw new ConflictException('Этот никнейм уже занят');
    user.username = raw;
    return this.userRepo.save(user);
  }

  async createOrUpdateFromPayload(payload: JwtPayload): Promise<User> {
    const displayName =
      payload.name?.trim() || payload.email?.split('@')[0] || payload.sub;
    let user = await this.userRepo.findOne({ where: { id: payload.sub } });
    if (user) {
      user.email = payload.email;
      // `sync` вызывается при каждом заходе/перезагрузке клиента.
      // Чтобы не "откатывать" имя, которое уже вручную/пользовательски задано в БД,
      // не перезаписываем `displayName`, если он уже существует.
      if (!user.displayName?.trim()) {
        user.displayName = displayName;
      }
      user.avatarUrl = payload.picture ?? null;
      return this.userRepo.save(user);
    }
    user = this.userRepo.create({
      id: payload.sub,
      email: payload.email,
      displayName,
      avatarUrl: payload.picture ?? null,
    });
    return this.userRepo.save(user);
  }

  async searchByQuery(q: string, limit = 20): Promise<User[]> {
    const term = `%${q.trim()}%`;
    if (!term || term === '%%') return [];
    return this.userRepo
      .createQueryBuilder('u')
      .where(
        'u.email ILIKE :term OR u.displayName ILIKE :term OR (u.username IS NOT NULL AND u.username ILIKE :term)',
        { term },
      )
      .orderBy('u.displayName')
      .take(limit)
      .getMany();
  }

  /**
   * Удаляет пользователя и все связанные с ним данные (сообщения, участникства, друзья, группы, комнаты и т.д.).
   */
  async deleteAccount(userId: string): Promise<void> {
    await this.contentReportRepo
      .createQueryBuilder()
      .delete()
      .where('"reporterId" = :id OR "reportedUserId" = :id', { id: userId })
      .execute();
    await this.joinTokenRepo.delete({ userId });
    await this.msgRepo.delete({ senderId: userId });
    await this.partRepo.delete({ userId });
    const myRooms = await this.videoRoomRepo.find({
      where: { createdById: userId },
    });
    for (const room of myRooms) {
      await this.joinTokenRepo.delete({ roomName: room.livekitRoomName });
    }
    await this.videoRoomRepo.delete({ createdById: userId });
    await this.convoRepo.delete({ type: 'direct', userAId: userId });
    await this.convoRepo.delete({ type: 'direct', userBId: userId });
    await this.groupMemberRepo.delete({ userId });
    await this.friendshipRepo
      .createQueryBuilder()
      .delete()
      .where('userAId = :id OR userBId = :id', { id: userId })
      .execute();
    await this.userRepo.delete({ id: userId });
  }
}
