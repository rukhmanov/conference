import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Server } from 'socket.io';
import type { Socket } from 'socket.io';
import type { JwtPayload } from '../auth/jwt-auth.guard';
import { MessageService } from './message.service';
import { ConversationService } from './conversation.service';
import { UserService } from './user.service';
import {
  FriendshipService,
  type FriendshipRelation,
} from './friendship.service';

export interface ChatMessageAttachment {
  type: 'image' | 'video' | 'voice';
  key: string;
  url?: string;
  durationMs?: number;
}

/** Payload для события нового сообщения (то же, что возвращает API messages) */
export interface ChatMessagePayload {
  id: string;
  conversationId: string;
  senderId: string;
  seq: number;
  content: string;
  attachments?: ChatMessageAttachment[];
  createdAt: string;
  /** ISO или null, если сообщение не редактировали. */
  editedAt?: string | null;
  replyToId?: string | null;
  replyTo?: { id: string; content: string; senderId: string };
  /** Пересланное сообщение: автор оригинала (снимок имени). */
  forwardedFrom?: {
    messageId: string;
    senderId: string;
    senderDisplayName: string;
  };
  reactions?: Array<{ emoji: string; userIds: string[]; count: number }>;
}

/** Расширение Socket с полем user после аутентификации */
interface AuthenticatedSocket extends Socket {
  userId?: string;
}

function toIso(date: Date): string {
  return typeof date === 'string' ? date : date.toISOString();
}

const G = '\x1b[32m';
const B = '\x1b[34m';
const R = '\x1b[31m';
const X = '\x1b[0m';

/** Логи трафика сокета: в dev по умолчанию вкл.; в prod — только SOCKET_TRAFFIC_LOG=true */
function isSocketTrafficLogEnabled(): boolean {
  const v = process.env.SOCKET_TRAFFIC_LOG;
  if (v === '0' || v === 'false') return false;
  if (v === '1' || v === 'true') return true;
  return process.env.NODE_ENV !== 'production';
}

@WebSocketGateway({
  cors: { origin: true },
  namespace: '/',
})
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(ChatGateway.name);

  /** Сколько активных сокетов на пользователя (несколько вкладок). */
  private readonly onlineSocketCountByUserId = new Map<string, number>();

  constructor(
    private readonly jwtService: JwtService,
    private readonly messages: MessageService,
    private readonly conversations: ConversationService,
    private readonly users: UserService,
    private readonly friendships: FriendshipService,
  ) {}

  /** Цветной трафик: [IN] от клиента, [OUT] к клиенту; ✓ / ✗ в тексте ответа. */
  private socketTraffic(message: string): void {
    if (!isSocketTrafficLogEnabled()) return;
    this.logger.log(message);
  }

  async handleConnection(client: AuthenticatedSocket): Promise<void> {
    const token =
      client.handshake.auth?.token ??
      client.handshake.headers?.authorization?.replace(/^Bearer\s+/i, '') ??
      null;
    if (!token) {
      client.disconnect();
      return;
    }
    try {
      const payload = this.jwtService.verify<JwtPayload>(token);
      if (!payload?.sub) {
        client.disconnect();
        return;
      }
      client.userId = payload.sub;
    } catch {
      client.disconnect();
      return;
    }

    const userId = client.userId;
    const snapshotUserIds = [...this.onlineSocketCountByUserId.keys()].filter(
      (id) => id !== userId,
    );
    client.emit('presence:snapshot', { userIds: snapshotUserIds });
    await client.join('presence');
    await client.join(`user:${userId}`);
    this.markUserOnline(client);
    void this.emitContactsSnapshotOnConnect(userId);
  }

  handleDisconnect(client: AuthenticatedSocket): void {
    this.markUserOffline(client.userId);
  }

  /** Первое подключение пользователя → уведомляем остальных в `presence`. */
  private markUserOnline(client: AuthenticatedSocket): void {
    const userId = client.userId;
    if (!userId) return;
    const next = (this.onlineSocketCountByUserId.get(userId) ?? 0) + 1;
    this.onlineSocketCountByUserId.set(userId, next);
    if (next === 1) {
      client.broadcast.to('presence').emit('user:online', { userId });
    }
  }

  /** Последнее отключение → БД lastSeenAt + событие offline в `presence`. */
  private markUserOffline(userId: string | undefined): void {
    if (!userId) return;
    const prev = this.onlineSocketCountByUserId.get(userId) ?? 0;
    if (prev <= 1) {
      this.onlineSocketCountByUserId.delete(userId);
      void this.users
        .recordLastSeenAt(userId)
        .then((lastSeenAt) => {
          this.server
            .to('presence')
            .emit('user:offline', { userId, lastSeenAt });
        })
        .catch(() => {
          this.server.to('presence').emit('user:offline', { userId });
        });
      return;
    }
    this.onlineSocketCountByUserId.set(userId, prev - 1);
  }

  /** Push в комнаты `user:{id}` всех участников диалога (модель «как в Telegram»). */
  private pushToConversationParticipants(
    conversationId: string,
    event: string,
    payload: unknown,
  ): void {
    void this.emitToConversationParticipants(
      conversationId,
      event,
      payload,
    ).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `push ${event} to conversation ${conversationId}: ${msg}`,
      );
    });
  }

  private async emitToConversationParticipants(
    conversationId: string,
    event: string,
    payload: unknown,
  ): Promise<void> {
    const rawUserIds =
      await this.conversations.listParticipantUserIds(conversationId);
    const userIds = [
      ...new Set(
        rawUserIds.filter((uid) => typeof uid === 'string' && uid.length > 0),
      ),
    ];
    if (userIds.length === 0) {
      this.logger.warn(
        `push ${event} skipped for conversation ${conversationId}: no participants`,
      );
      return;
    }
    this.socketTraffic(
      `${G}[OUT] ✓ → ${event}${X} ${JSON.stringify({ conversationId, receivers: userIds.length })}`,
    );
    for (const uid of userIds) {
      this.server.to(`user:${uid}`).emit(event, payload);
    }
  }

  /**
   * Устарело: доставка сообщений идёт в `user:{userId}` при подключении.
   * Оставлено для совместимости со старыми клиентами (join в пустую комнату не мешает).
   */
  @SubscribeMessage('conversation:join')
  handleJoinConversation(
    client: AuthenticatedSocket,
    payload: { conversationId: string },
  ): void {
    this.socketTraffic(
      `${B}[IN] ← conversation:join${X} ${JSON.stringify(payload ?? {})}`,
    );
    const id = payload?.conversationId;
    if (!id || typeof id !== 'string') return;
    const room = `conversation:${id}`;
    client.join(room);
  }

  @SubscribeMessage('conversation:leave')
  handleLeaveConversation(
    client: AuthenticatedSocket,
    payload: { conversationId: string },
  ): void {
    this.socketTraffic(
      `${B}[IN] ← conversation:leave${X} ${JSON.stringify(payload ?? {})}`,
    );
    const id = payload?.conversationId;
    if (!id || typeof id !== 'string') return;
    client.leave(`conversation:${id}`);
  }

  /**
   * Рассылаем typing остальным участникам в их персональные комнаты `user:{id}`.
   */
  @SubscribeMessage('typing')
  async handleTyping(
    client: AuthenticatedSocket,
    payload: { conversationId: string; isTyping: boolean },
  ): Promise<void> {
    this.socketTraffic(
      `${B}[IN] ← typing${X} ${JSON.stringify(payload ?? {})}`,
    );
    const { conversationId, isTyping } = payload ?? {};
    if (!conversationId || typeof conversationId !== 'string') return;
    const out = { conversationId, userId: client.userId, isTyping: !!isTyping };
    this.socketTraffic(`${G}[OUT] ✓ → typing${X} ${JSON.stringify(out)}`);
    const senderId = client.userId;
    try {
      const userIds =
        await this.conversations.listParticipantUserIds(conversationId);
      for (const uid of userIds) {
        if (senderId && uid === senderId) continue;
        this.server.to(`user:${uid}`).emit('typing', out);
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      this.logger.warn(`typing broadcast failed: ${msg}`);
    }
  }

  @SubscribeMessage('conversation:list')
  async handleConversationList(
    client: AuthenticatedSocket,
    payload: { archived?: boolean },
  ): Promise<{ conversations: unknown[] } | { error: string }> {
    this.socketTraffic(
      `${B}[IN] ← conversation:list${X} ${JSON.stringify(payload ?? {})}`,
    );
    const userId = client.userId;
    if (!userId) {
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:list (error)${X} {"error":"Unauthorized"}`,
      );
      return { error: 'Unauthorized' };
    }
    if (payload?.archived != null && typeof payload.archived !== 'boolean') {
      return { error: 'archived must be boolean' };
    }
    try {
      const conversations = await this.conversations.listConversations(userId, {
        archived: payload?.archived ?? false,
      });
      this.socketTraffic(
        `${G}[OUT] ✓ → conversation:list${X} {"conversations":${conversations.length}}`,
      );
      return { conversations };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:list (error)${X} {"error":"${msg}"}`,
      );
      return { error: msg };
    }
  }

  @SubscribeMessage('conversation:get')
  async handleConversationGet(
    client: AuthenticatedSocket,
    payload: { conversationId?: string },
  ): Promise<{ conversation: unknown } | { error: string }> {
    this.socketTraffic(
      `${B}[IN] ← conversation:get${X} ${JSON.stringify(payload ?? {})}`,
    );
    const userId = client.userId;
    const id = payload?.conversationId;
    if (!userId) {
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:get (error)${X} {"error":"Unauthorized"}`,
      );
      return { error: 'Unauthorized' };
    }
    if (!id || typeof id !== 'string') {
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:get (error)${X} {"error":"conversationId is required"}`,
      );
      return { error: 'conversationId is required' };
    }
    try {
      const conversation = await this.conversations.getConversation(id, userId);
      this.socketTraffic(
        `${G}[OUT] ✓ → conversation:get${X} {"conversationId":"${id}"}`,
      );
      // Debug: покажем lastReadAt участников (важно для отладки read-receipts).
      const convoAny = conversation as any;
      const participants: Array<{ userId: string; lastReadAt: string | null }> =
        Array.isArray(convoAny?.participants)
          ? convoAny.participants.map((p: any) => ({
              userId: p.userId,
              lastReadAt: p.lastReadAt
                ? new Date(p.lastReadAt).toISOString()
                : null,
            }))
          : [];
      if (participants.length) {
        this.socketTraffic(
          `[read-debug] conversationId=${id} participantsLastReadAt=${JSON.stringify(participants)}`,
        );
      }
      return { conversation };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:get (error)${X} {"error":"${msg}"}`,
      );
      return { error: msg };
    }
  }

  @SubscribeMessage('conversation:archive')
  async handleConversationArchive(
    client: AuthenticatedSocket,
    payload: { conversationId?: string; archived?: boolean },
  ): Promise<{ archivedAt: Date | null } | { error: string }> {
    this.socketTraffic(
      `${B}[IN] ← conversation:archive${X} ${JSON.stringify(payload ?? {})}`,
    );
    const userId = client.userId;
    if (!userId) {
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:archive (error)${X} {"error":"Unauthorized"}`,
      );
      return { error: 'Unauthorized' };
    }

    const conversationId = payload?.conversationId;
    if (!conversationId || typeof conversationId !== 'string') {
      return { error: 'conversationId is required' };
    }

    const archived = payload?.archived;
    if (typeof archived !== 'boolean') {
      return { error: 'archived is required' };
    }

    try {
      const archivedAt = await this.conversations.setConversationArchived(
        conversationId,
        userId,
        archived,
      );
      return { archivedAt };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:archive (error)${X} {"error":"${msg}"}`,
      );
      return { error: msg };
    }
  }

  @SubscribeMessage('conversation:pin')
  async handleConversationPin(
    client: AuthenticatedSocket,
    payload: { conversationId?: string; messageId?: string | null },
  ): Promise<
    | {
        pinnedMessage: {
          id: string;
          content: string;
          senderId: string;
          seq: number;
        } | null;
      }
    | { error: string }
  > {
    this.socketTraffic(
      `${B}[IN] ← conversation:pin${X} ${JSON.stringify(payload ?? {})}`,
    );
    const userId = client.userId;
    const conversationId = payload?.conversationId;
    const messageId =
      payload?.messageId === undefined
        ? undefined
        : payload.messageId === null || payload.messageId === ''
          ? null
          : payload.messageId;
    if (!userId) {
      return { error: 'Unauthorized' };
    }
    if (!conversationId || typeof conversationId !== 'string') {
      return { error: 'conversationId is required' };
    }
    if (messageId === undefined) {
      return { error: 'messageId is required (or null to unpin)' };
    }
    try {
      const { pinnedMessage } = await this.conversations.setPinnedMessage(
        conversationId,
        userId,
        messageId,
      );
      this.pushToConversationParticipants(
        conversationId,
        'conversation:pinned',
        {
          conversationId,
          pinnedMessage,
        },
      );
      this.socketTraffic(`${G}[OUT] ✓ → conversation:pin${X}`);
      return { pinnedMessage };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:pin (error)${X} {"error":"${msg}"}`,
      );
      return { error: msg };
    }
  }

  @SubscribeMessage('message:react')
  async handleMessageReact(
    client: AuthenticatedSocket,
    payload: { conversationId?: string; messageId?: string; emoji?: string },
  ): Promise<
    | { reactions: Array<{ emoji: string; userIds: string[]; count: number }> }
    | { error: string }
  > {
    this.socketTraffic(
      `${B}[IN] ← message:react${X} ${JSON.stringify({ ...payload, emoji: payload?.emoji ? '…' : '' })}`,
    );
    const userId = client.userId;
    const conversationId = payload?.conversationId;
    const messageId = payload?.messageId;
    const emoji = payload?.emoji ?? '';
    if (!userId) return { error: 'Unauthorized' };
    if (!conversationId || typeof conversationId !== 'string') {
      return { error: 'conversationId is required' };
    }
    if (!messageId || typeof messageId !== 'string') {
      return { error: 'messageId is required' };
    }
    try {
      const reactions = await this.messages.toggleMessageReaction(
        conversationId,
        userId,
        messageId,
        emoji,
      );
      this.pushToConversationParticipants(conversationId, 'message:reactions', {
        conversationId,
        messageId,
        reactions,
      });
      this.socketTraffic(`${G}[OUT] ✓ → message:react${X}`);
      return { reactions };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      this.socketTraffic(
        `${R}[OUT] ✗ → message:react (error)${X} {"error":"${msg}"}`,
      );
      return { error: msg };
    }
  }

  @SubscribeMessage('conversation:messages')
  async handleConversationMessages(
    client: AuthenticatedSocket,
    payload: { conversationId?: string; before?: string; limit?: number },
  ): Promise<{ messages: unknown[] } | { error: string }> {
    this.socketTraffic(
      `${B}[IN] ← conversation:messages${X} ${JSON.stringify(payload ?? {})}`,
    );
    const userId = client.userId;
    const conversationId = payload?.conversationId;
    if (!userId) {
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:messages (error)${X} {"error":"Unauthorized"}`,
      );
      return { error: 'Unauthorized' };
    }
    if (!conversationId || typeof conversationId !== 'string') {
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:messages (error)${X} {"error":"conversationId is required"}`,
      );
      return { error: 'conversationId is required' };
    }
    try {
      const limit =
        payload?.limit != null
          ? Math.max(1, Math.min(100, payload.limit))
          : undefined;
      const messages = await this.messages.listMessages({
        conversationId,
        userId,
        beforeId: payload?.before,
        limit,
      });
      this.socketTraffic(
        `${G}[OUT] ✓ → conversation:messages${X} {"messages":${messages.length}}`,
      );
      return {
        messages: messages.map((m) => ({
          ...m,
          createdAt: toIso(m.createdAt),
          editedAt: m.editedAt ? toIso(m.editedAt) : null,
          reactions: m.reactions ?? [],
        })),
      };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:messages (error)${X} {"error":"${msg}"}`,
      );
      return { error: msg };
    }
  }

  @SubscribeMessage('conversation:messagesAfter')
  async handleConversationMessagesAfter(
    client: AuthenticatedSocket,
    payload: { conversationId?: string; after?: string; limit?: number },
  ): Promise<{ messages: unknown[] } | { error: string }> {
    this.socketTraffic(
      `${B}[IN] ← conversation:messagesAfter${X} ${JSON.stringify(payload ?? {})}`,
    );
    const userId = client.userId;
    const conversationId = payload?.conversationId;
    if (!userId) {
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:messagesAfter (error)${X} {"error":"Unauthorized"}`,
      );
      return { error: 'Unauthorized' };
    }
    if (!conversationId || typeof conversationId !== 'string') {
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:messagesAfter (error)${X} {"error":"conversationId is required"}`,
      );
      return { error: 'conversationId is required' };
    }

    const after = payload?.after;
    if (!after || typeof after !== 'string') {
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:messagesAfter (error)${X} {"error":"after is required"}`,
      );
      return { error: 'after is required' };
    }

    try {
      const limit =
        payload?.limit != null
          ? Math.max(1, Math.min(100, payload.limit))
          : undefined;

      const messages = await this.messages.listMessagesAfter({
        conversationId,
        userId,
        afterId: after,
        limit,
      });

      this.socketTraffic(
        `${G}[OUT] ✓ → conversation:messagesAfter${X} {"messages":${messages.length}}`,
      );

      return {
        messages: messages.map((m) => ({
          ...m,
          createdAt: toIso(m.createdAt),
          editedAt: m.editedAt ? toIso(m.editedAt) : null,
          reactions: m.reactions ?? [],
        })),
      };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:messagesAfter (error)${X} {"error":"${msg}"}`,
      );
      return { error: msg };
    }
  }

  @SubscribeMessage('conversation:search')
  async handleConversationSearch(
    client: AuthenticatedSocket,
    payload: { conversationId?: string; query?: string; limit?: number },
  ): Promise<{ results: ChatMessagePayload[] } | { error: string }> {
    this.socketTraffic(
      `${B}[IN] ← conversation:search${X} ${JSON.stringify(payload ?? {})}`,
    );
    const userId = client.userId;
    const conversationId = payload?.conversationId;
    const query = payload?.query ?? '';
    if (!userId) {
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:search (error)${X} {"error":"Unauthorized"}`,
      );
      return { error: 'Unauthorized' };
    }
    if (!conversationId || typeof conversationId !== 'string') {
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:search (error)${X} {"error":"conversationId is required"}`,
      );
      return { error: 'conversationId is required' };
    }
    try {
      const results = await this.messages.searchMessages({
        conversationId,
        userId,
        query,
        limit: payload?.limit,
      });
      const mapped = results.map<ChatMessagePayload>((m) => ({
        id: m.id,
        conversationId: m.conversationId,
        senderId: m.senderId,
        seq: m.seq,
        content: m.content,
        attachments: [],
        createdAt: toIso(m.createdAt),
        editedAt: m.editedAt ? toIso(m.editedAt) : null,
        reactions: [],
        ...(m.forwardedFrom ? { forwardedFrom: m.forwardedFrom } : {}),
      }));
      this.socketTraffic(
        `${G}[OUT] ✓ → conversation:search${X} {"results":${mapped.length}}`,
      );
      return { results: mapped };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:search (error)${X} {"error":"${msg}"}`,
      );
      return { error: msg };
    }
  }

  @SubscribeMessage('conversation:messagesAround')
  async handleConversationMessagesAround(
    client: AuthenticatedSocket,
    payload: {
      conversationId?: string;
      messageId?: string;
      before?: number;
      after?: number;
    },
  ): Promise<
    | {
        anchor: ChatMessagePayload;
        before: ChatMessagePayload[];
        after: ChatMessagePayload[];
      }
    | { error: string }
  > {
    this.socketTraffic(
      `${B}[IN] ← conversation:messagesAround${X} ${JSON.stringify(payload ?? {})}`,
    );
    const userId = client.userId;
    const conversationId = payload?.conversationId;
    const messageId = payload?.messageId;
    if (!userId) {
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:messagesAround (error)${X} {"error":"Unauthorized"}`,
      );
      return { error: 'Unauthorized' };
    }
    if (!conversationId || typeof conversationId !== 'string') {
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:messagesAround (error)${X} {"error":"conversationId is required"}`,
      );
      return { error: 'conversationId is required' };
    }
    if (!messageId || typeof messageId !== 'string') {
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:messagesAround (error)${X} {"error":"messageId is required"}`,
      );
      return { error: 'messageId is required' };
    }
    try {
      const res = await this.messages.listMessagesAround({
        conversationId,
        userId,
        messageId,
        beforeLimit: payload?.before,
        afterLimit: payload?.after,
      });
      const allIds = [
        res.anchor.id,
        ...res.before.map((x) => x.id),
        ...res.after.map((x) => x.id),
      ];
      const reactionMap =
        await this.messages.getReactionGroupsForMessages(allIds);
      const mapMsg = (m: any): ChatMessagePayload => ({
        id: m.id,
        conversationId: m.conversationId,
        senderId: m.senderId,
        seq: m.seq,
        content: m.content,
        attachments: (m.attachments ?? []) as ChatMessageAttachment[],
        createdAt: toIso(m.createdAt as Date),
        editedAt: m.editedAt ? toIso(m.editedAt as Date) : null,
        replyToId: m.replyToId ?? null,
        reactions: reactionMap.get(m.id) ?? [],
        ...(m.forwardedFromMessageId && m.forwardedFromSenderId
          ? {
              forwardedFrom: {
                messageId: m.forwardedFromMessageId,
                senderId: m.forwardedFromSenderId,
                senderDisplayName:
                  String(m.forwardedFromSenderName ?? '').trim() || '…',
              },
            }
          : {}),
      });
      const anchor = mapMsg(res.anchor);
      const before = res.before.map(mapMsg);
      const after = res.after.map(mapMsg);
      this.socketTraffic(
        `${G}[OUT] ✓ → conversation:messagesAround${X} {"before":${before.length},"after":${after.length}}`,
      );
      return { anchor, before, after };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:messagesAround (error)${X} {"error":"${msg}"}`,
      );
      return { error: msg };
    }
  }

  @SubscribeMessage('message:send')
  async handleMessageSend(
    client: AuthenticatedSocket,
    payload: {
      conversationId?: string;
      content?: string;
      attachments?: ChatMessageAttachment[];
      replyToId?: string | null;
      forwardFromMessageId?: string;
      forwardFromConversationId?: string;
    },
  ): Promise<{ message: ChatMessagePayload } | { error: string }> {
    this.socketTraffic(
      `${B}[IN] ← message:send${X} ${JSON.stringify({ ...payload, content: payload?.content ? '[...]' : '' })}`,
    );
    const userId = client.userId;
    const conversationId = payload?.conversationId;
    const content = payload?.content ?? '';
    const attachments = Array.isArray(payload?.attachments)
      ? payload.attachments
      : undefined;
    const replyToId = payload?.replyToId ?? undefined;
    const fwdId =
      typeof payload?.forwardFromMessageId === 'string'
        ? payload.forwardFromMessageId
        : undefined;
    const forwardFromMessageId = fwdId?.trim() || undefined;
    const forwardFromConversationId =
      typeof payload?.forwardFromConversationId === 'string'
        ? payload.forwardFromConversationId.trim() || undefined
        : undefined;
    if (!userId) {
      this.socketTraffic(
        `${R}[OUT] ✗ → message:send (error)${X} {"error":"Unauthorized"}`,
      );
      return { error: 'Unauthorized' };
    }
    if (!conversationId || typeof conversationId !== 'string') {
      this.socketTraffic(
        `${R}[OUT] ✗ → message:send (error)${X} {"error":"conversationId is required"}`,
      );
      return { error: 'conversationId is required' };
    }
    try {
      const message = await this.messages.sendMessage(
        conversationId,
        userId,
        content,
        attachments,
        replyToId,
        forwardFromMessageId
          ? {
              messageId: forwardFromMessageId,
              ...(forwardFromConversationId
                ? { sourceConversationId: forwardFromConversationId }
                : {}),
            }
          : null,
      );
      const payloadOut: ChatMessagePayload = {
        ...message,
        createdAt: toIso(message.createdAt),
        editedAt: message.editedAt ? toIso(message.editedAt) : null,
        reactions: message.reactions ?? [],
      };
      this.emitNewMessage(conversationId, payloadOut);
      this.socketTraffic(
        `${G}[OUT] ✓ → message:send${X} {"messageId":"${payloadOut.id}","createdAt":"${payloadOut.createdAt}","conversationId":"${conversationId}","senderId":"${userId}"}`,
      );
      return { message: payloadOut };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      this.socketTraffic(
        `${R}[OUT] ✗ → message:send (error)${X} {"error":"${msg}"}`,
      );
      return { error: msg };
    }
  }

  @SubscribeMessage('message:edit')
  async handleMessageEdit(
    client: AuthenticatedSocket,
    payload: { conversationId?: string; messageId?: string; content?: string },
  ): Promise<{ message: ChatMessagePayload } | { error: string }> {
    this.socketTraffic(
      `${B}[IN] ← message:edit${X} ${JSON.stringify({ ...payload, content: payload?.content ? '[...]' : '' })}`,
    );
    const userId = client.userId;
    const conversationId = payload?.conversationId;
    const messageId = payload?.messageId;
    const content = payload?.content ?? '';
    if (!userId) {
      this.socketTraffic(
        `${R}[OUT] ✗ → message:edit (error)${X} {"error":"Unauthorized"}`,
      );
      return { error: 'Unauthorized' };
    }
    if (!conversationId || typeof conversationId !== 'string') {
      this.socketTraffic(
        `${R}[OUT] ✗ → message:edit (error)${X} {"error":"conversationId is required"}`,
      );
      return { error: 'conversationId is required' };
    }
    if (!messageId || typeof messageId !== 'string') {
      this.socketTraffic(
        `${R}[OUT] ✗ → message:edit (error)${X} {"error":"messageId is required"}`,
      );
      return { error: 'messageId is required' };
    }
    try {
      const message = await this.messages.updateMessage(
        conversationId,
        userId,
        messageId,
        content,
      );
      const payloadOut: ChatMessagePayload = {
        ...message,
        createdAt: toIso(message.createdAt),
        editedAt: message.editedAt ? toIso(message.editedAt) : null,
        reactions: message.reactions ?? [],
      };
      this.pushToConversationParticipants(conversationId, 'message:updated', {
        conversationId,
        message: payloadOut,
      });
      this.socketTraffic(
        `${G}[OUT] ✓ → message:edit${X} {"messageId":"${payloadOut.id}"}`,
      );
      return { message: payloadOut };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      this.socketTraffic(
        `${R}[OUT] ✗ → message:edit (error)${X} {"error":"${msg}"}`,
      );
      return { error: msg };
    }
  }

  @SubscribeMessage('message:attachments')
  async handleMessageAttachments(
    client: AuthenticatedSocket,
    payload: {
      conversationId?: string;
      messageId?: string;
      keepAttachmentKeys?: string[];
    },
  ): Promise<
    | { message: ChatMessagePayload }
    | { deletedIds: string[] }
    | { error: string }
  > {
    this.socketTraffic(
      `${B}[IN] ← message:attachments${X} ${JSON.stringify({
        conversationId: payload?.conversationId,
        messageId: payload?.messageId,
        keepAttachmentKeys: payload?.keepAttachmentKeys?.length,
      })}`,
    );
    const userId = client.userId;
    const conversationId = payload?.conversationId;
    const messageId = payload?.messageId;
    const keepAttachmentKeys = Array.isArray(payload?.keepAttachmentKeys)
      ? payload.keepAttachmentKeys.filter(
          (k): k is string => typeof k === 'string',
        )
      : [];
    if (!userId) {
      this.socketTraffic(
        `${R}[OUT] ✗ → message:attachments (error)${X} {"error":"Unauthorized"}`,
      );
      return { error: 'Unauthorized' };
    }
    if (!conversationId || typeof conversationId !== 'string') {
      this.socketTraffic(
        `${R}[OUT] ✗ → message:attachments (error)${X} {"error":"conversationId is required"}`,
      );
      return { error: 'conversationId is required' };
    }
    if (!messageId || typeof messageId !== 'string') {
      this.socketTraffic(
        `${R}[OUT] ✗ → message:attachments (error)${X} {"error":"messageId is required"}`,
      );
      return { error: 'messageId is required' };
    }
    try {
      const result = await this.messages.updateMessageAttachments(
        conversationId,
        userId,
        messageId,
        keepAttachmentKeys,
      );
      if (result.deleted) {
        this.pushToConversationParticipants(conversationId, 'message:deleted', {
          conversationId,
          messageIds: [result.messageId],
        });
        if (result.pinCleared) {
          this.pushToConversationParticipants(
            conversationId,
            'conversation:pinned',
            {
              conversationId,
              pinnedMessage: null,
            },
          );
        }
        this.socketTraffic(
          `${G}[OUT] ✓ → message:attachments (deleted)${X} {"messageId":"${result.messageId}"}`,
        );
        return { deletedIds: [result.messageId] };
      }
      const payloadOut: ChatMessagePayload = {
        id: result.id,
        conversationId: result.conversationId,
        senderId: result.senderId,
        seq: result.seq,
        content: result.content,
        attachments: result.attachments,
        createdAt: toIso(result.createdAt),
        editedAt: result.editedAt ? toIso(result.editedAt) : null,
        replyToId: result.replyToId ?? null,
        reactions: result.reactions ?? [],
        ...(result.forwardedFrom
          ? { forwardedFrom: result.forwardedFrom }
          : {}),
      };
      this.pushToConversationParticipants(conversationId, 'message:updated', {
        conversationId,
        message: payloadOut,
      });
      this.socketTraffic(
        `${G}[OUT] ✓ → message:attachments${X} {"messageId":"${payloadOut.id}"}`,
      );
      return { message: payloadOut };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      this.socketTraffic(
        `${R}[OUT] ✗ → message:attachments (error)${X} {"error":"${msg}"}`,
      );
      return { error: msg };
    }
  }

  @SubscribeMessage('message:delete')
  async handleMessageDelete(
    client: AuthenticatedSocket,
    payload: { conversationId?: string; messageIds?: string[] },
  ): Promise<{ deletedIds: string[] } | { error: string }> {
    this.socketTraffic(
      `${B}[IN] ← message:delete${X} ${JSON.stringify({ ...payload, messageIds: payload?.messageIds?.length })}`,
    );
    const userId = client.userId;
    const conversationId = payload?.conversationId;
    const messageIds = Array.isArray(payload?.messageIds)
      ? payload.messageIds
      : [];
    if (!userId) {
      this.socketTraffic(
        `${R}[OUT] ✗ → message:delete (error)${X} {"error":"Unauthorized"}`,
      );
      return { error: 'Unauthorized' };
    }
    if (!conversationId || typeof conversationId !== 'string') {
      this.socketTraffic(
        `${R}[OUT] ✗ → message:delete (error)${X} {"error":"conversationId is required"}`,
      );
      return { error: 'conversationId is required' };
    }
    if (messageIds.length === 0) {
      this.socketTraffic(
        `${R}[OUT] ✗ → message:delete (error)${X} {"error":"messageIds is required"}`,
      );
      return { error: 'messageIds is required' };
    }
    try {
      const { deletedIds, pinCleared } = await this.messages.deleteMessages(
        conversationId,
        userId,
        messageIds,
      );
      this.pushToConversationParticipants(conversationId, 'message:deleted', {
        conversationId,
        messageIds: deletedIds,
      });
      if (pinCleared) {
        this.pushToConversationParticipants(
          conversationId,
          'conversation:pinned',
          {
            conversationId,
            pinnedMessage: null,
          },
        );
      }
      this.socketTraffic(
        `${G}[OUT] ✓ → message:delete${X} {"deletedIds":${deletedIds.length}}`,
      );
      return { deletedIds };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      this.socketTraffic(
        `${R}[OUT] ✗ → message:delete (error)${X} {"error":"${msg}"}`,
      );
      return { error: msg };
    }
  }

  @SubscribeMessage('conversation:read')
  async handleConversationRead(
    client: AuthenticatedSocket,
    payload: { conversationId?: string; lastReadSeq?: number },
  ): Promise<{ lastReadSeq: number; unreadCount: number } | { error: string }> {
    this.socketTraffic(
      `${B}[IN] ← conversation:read${X} ${JSON.stringify({
        conversationId: payload?.conversationId,
        userId: client.userId,
      })}`,
    );
    const userId = client.userId;
    const id = payload?.conversationId;
    if (!userId) {
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:read (error)${X} {"error":"Unauthorized"}`,
      );
      return { error: 'Unauthorized' };
    }
    if (!id || typeof id !== 'string') {
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:read (error)${X} {"error":"conversationId is required"}`,
      );
      return { error: 'conversationId is required' };
    }
    const lastReadSeq = payload?.lastReadSeq;
    const lastReadSeqNum = Number(lastReadSeq);
    if (lastReadSeq == null || !Number.isFinite(lastReadSeqNum)) {
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:read (error)${X} {"error":"lastReadSeq is required"}`,
      );
      return { error: 'lastReadSeq is required' };
    }
    try {
      const updatedSeq = await this.conversations.markAsRead(
        id,
        userId,
        lastReadSeqNum,
      );
      const unreadCount = await this.conversations.countUnreadFromOthers(
        id,
        userId,
      );
      this.emitReadStatus(id, userId, updatedSeq, unreadCount);
      this.socketTraffic(
        `${G}[OUT] ✓ → conversation:read${X} {"lastReadSeq":"${updatedSeq}","unreadCount":${unreadCount}}`,
      );
      return { lastReadSeq: updatedSeq, unreadCount };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:read (error)${X} {"error":"${msg}"}`,
      );
      return { error: msg };
    }
  }

  @SubscribeMessage('conversation:direct')
  async handleConversationDirect(
    client: AuthenticatedSocket,
    payload: { otherUserId?: string },
  ): Promise<{ id: string } | { error: string }> {
    this.socketTraffic(
      `${B}[IN] ← conversation:direct${X} ${JSON.stringify(payload ?? {})}`,
    );
    const userId = client.userId;
    const otherUserId = payload?.otherUserId ?? '';
    if (!userId) {
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:direct (error)${X} {"error":"Unauthorized"}`,
      );
      return { error: 'Unauthorized' };
    }
    try {
      const convo = await this.conversations.getOrCreateDirect(
        userId,
        otherUserId,
      );
      this.socketTraffic(
        `${G}[OUT] ✓ → conversation:direct${X} {"id":"${convo.id}"}`,
      );
      return { id: convo.id };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      this.socketTraffic(
        `${R}[OUT] ✗ → conversation:direct (error)${X} {"error":"${msg}"}`,
      );
      return { error: msg };
    }
  }

  /**
   * Вызывается из ConversationsController после сохранения сообщения.
   * Рассылает новое сообщение всем подписчикам диалога.
   */
  emitNewMessage(conversationId: string, message: ChatMessagePayload): void {
    this.socketTraffic(
      `${G}[OUT] ✓ → message${X} ${JSON.stringify({
        conversationId,
        messageId: message.id,
        createdAt: message.createdAt,
        senderId: message.senderId,
      })}`,
    );
    this.pushToConversationParticipants(conversationId, 'message', message);
  }

  /**
   * Рассылает статус прочтения в комнату диалога (включая отправителя).
   */
  emitReadStatus(
    conversationId: string,
    userId: string,
    lastReadSeq: number,
    /** Оставшиеся непрочитанные для userId (только этот клиент применяет к бейджу). */
    readerUnreadCount?: number,
  ): void {
    this.socketTraffic(
      `${G}[OUT] ✓ → read-status${X} ${JSON.stringify({
        conversationId,
        userId,
        lastReadSeq,
        ...(readerUnreadCount !== undefined
          ? { unreadCount: readerUnreadCount }
          : {}),
      })}`,
    );
    const payload: {
      conversationId: string;
      userId: string;
      lastReadSeq: number;
      unreadCount?: number;
    } = {
      conversationId,
      userId,
      lastReadSeq,
    };
    if (readerUnreadCount !== undefined) {
      payload.unreadCount = readerUnreadCount;
    }
    this.pushToConversationParticipants(conversationId, 'read-status', payload);
  }

  /** Заблокированный — сразу обновить клиент (фото/статус), без смены чата. */
  emitFriendshipBlocked(
    notifyUserId: string,
    payload: { blockedByUserId: string; conversationId: string | null },
  ): void {
    this.server.to(`user:${notifyUserId}`).emit('friendship:blocked', payload);
  }

  emitFriendshipUnblocked(
    notifyUserId: string,
    payload: { unblockedByUserId: string; conversationId: string | null },
  ): void {
    this.server
      .to(`user:${notifyUserId}`)
      .emit('friendship:unblocked', payload);
  }

  /**
   * Счётчики заявок и (опционально) связь с `peerUserId` для обновления профиля/лички.
   */
  private async emitContactsStateToUser(
    userId: string,
    peerUserId: string | null,
  ): Promise<void> {
    const [incomingPendingCount, outgoingPendingCount] = await Promise.all([
      this.friendships.countIncomingPending(userId),
      this.friendships.countOutgoingPending(userId),
    ]);
    let relationWithPeer: FriendshipRelation | undefined;
    if (peerUserId && peerUserId !== userId) {
      relationWithPeer = await this.friendships.getFriendshipRelation(
        userId,
        peerUserId,
      );
    }
    const payload: {
      incomingPendingCount: number;
      outgoingPendingCount: number;
      peerUserId?: string;
      relationWithPeer?: FriendshipRelation;
    } = {
      incomingPendingCount,
      outgoingPendingCount,
    };
    if (peerUserId && peerUserId !== userId && relationWithPeer !== undefined) {
      payload.peerUserId = peerUserId;
      payload.relationWithPeer = relationWithPeer;
    }
    this.server.to(`user:${userId}`).emit('contacts:sync', payload);
  }

  /** После любого изменения контактов/заявок между двумя пользователями. */
  async notifyContactsSyncForPair(
    userIdA: string,
    userIdB: string,
  ): Promise<void> {
    if (!userIdA || !userIdB || userIdA === userIdB) return;
    await this.emitContactsStateToUser(userIdA, userIdB);
    await this.emitContactsStateToUser(userIdB, userIdA);
  }

  /** Только счётчики (при подключении сокета). */
  async emitContactsSnapshotOnConnect(userId: string): Promise<void> {
    if (!userId) return;
    await this.emitContactsStateToUser(userId, null);
  }
}
