import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { of } from 'rxjs';
import { environment } from '../../environments/environment';
import type { DirectBlockStatus } from '../shared/direct-block-status';

/** Связь контактов между текущим пользователем и другим (сервер). */
export type FriendshipRelation =
  | 'none'
  | 'accepted'
  | 'pending_sent'
  | 'pending_received';

export interface ApiUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  username?: string | null;
}

/** Публичная карточка пользователя по никнейму (`/users/by-username/...`). */
export interface PublicUserProfile {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  bio: string | null;
  lastSeenAt: string | null;
  /** Собеседник ограничил данные профиля (вы у него в блоке). */
  profileRestricted?: boolean;
  /** Только с JWT. */
  blockStatus?: DirectBlockStatus;
  /** Только с JWT: заявка / контакт с просматриваемым профилем. */
  friendshipStatus?: FriendshipRelation;
}

/** Жалоба текущего пользователя (ответ `GET /reports/my`). */
export interface ContentReportItem {
  id: string;
  targetType: 'group' | 'message' | 'user' | string;
  groupId: string | null;
  groupNameSnapshot: string | null;
  reportedUserId: string | null;
  reportedUsername: string | null;
  reportedDisplayName: string | null;
  messageId: string | null;
  conversationId: string | null;
  reason: string;
  details: string | null;
  status: 'pending' | 'reviewed' | 'dismissed' | string;
  createdAt: string;
}

/** Ответ `GET /reports/my` с пагинацией. */
export interface MyContentReportsPage {
  items: ContentReportItem[];
  nextCursor: string | null;
}

export interface MeResponse extends ApiUser {
  username: string | null;
  needsRegistration: boolean;
  bio: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationListItem {
  id: string;
  type: 'direct' | 'group' | 'self';
  title: string;
  avatarUrl: string | null;
  otherUserId?: string | null;
  /** Только direct: блокировка с вашей стороны — не показываем онлайн из сокета. */
  directBlockStatus?: DirectBlockStatus;
  groupId?: string | null;
  /** Роль в группе (только type === 'group'). */
  myGroupRole?: 'admin' | 'member' | null;
  /** Число участников группы на момент загрузки списка. */
  groupMemberCount?: number;
  /** Монотонный cursor чтения: до какого `Message.seq` дочитал текущий пользователь. */
  myLastReadSeq: number | null;
  /** Если != null, диалог заархивирован для текущего пользователя. */
  myArchivedAt: string | null;
  /** Количество непрочитанных сообщений именно для текущего пользователя. */
  unreadCount: number;
  lastMessage?: {
    id: string;
    content: string;
    createdAt: string;
    senderId: string;
    attachments?: { type: 'image' | 'video' | 'voice'; key: string; url?: string; durationMs?: number }[];
  } | null;
  updatedAt: string;
}

@Injectable({ providedIn: 'root' })
export class ChatApiService {
  private api = environment.apiUrl;

  constructor(private http: HttpClient) {}

  syncMe() {
    return this.http.post<MeResponse>(`${this.api}/users/sync`, {});
  }

  getMe() {
    return this.http.get<MeResponse | null>(`${this.api}/users/me`);
  }

  /**
   * Та же последовательность, что в authGuard: sync затем me.
   * Используется гостевым гардом и экраном входа, чтобы не гонять в чат без профиля.
   */
  async loadMeAfterSync(): Promise<MeResponse | null> {
    await firstValueFrom(this.syncMe().pipe(catchError(() => of(null)))).catch(() => null);
    return await firstValueFrom(
      this.getMe().pipe(
        catchError(() => of(null)),
        map((m) => m ?? null),
      ),
    ).catch(() => null);
  }

  patchMe(payload: { bio: string | null }) {
    return this.http.patch<MeResponse>(`${this.api}/users/me`, payload);
  }

  deleteAccount() {
    return this.http.delete<void>(`${this.api}/users/me`);
  }

  checkUsername(username: string) {
    return this.http.get<{ available: boolean }>(`${this.api}/users/check-username`, {
      params: { username: username.trim().toLowerCase() },
    });
  }

  completeRegistration(username: string) {
    return this.http.post<MeResponse>(`${this.api}/users/complete-registration`, {
      username: username.trim().toLowerCase(),
    });
  }

  getUserByUsername(username: string) {
    return this.http.get<PublicUserProfile>(`${this.api}/users/by-username/${encodeURIComponent(username)}`);
  }

  searchUsers(q: string) {
    return this.http.get<ApiUser[]>(`${this.api}/users/search`, { params: { q } });
  }

  listFriends() {
    return this.http.get<ApiUser[]>(`${this.api}/friends`);
  }

  listFriendRequests() {
    return this.http.get<{ friendshipId: string; from: ApiUser }[]>(`${this.api}/friends/requests`);
  }

  listOutgoingFriendRequests() {
    return this.http.get<{ friendshipId: string; to: ApiUser }[]>(`${this.api}/friends/sent-requests`);
  }

  blockUser(friendId: string) {
    return this.http.post<{ id: string; status: string }>(`${this.api}/friends/block`, { friendId });
  }

  unblockUser(friendId: string) {
    return this.http.post<{ ok: true }>(`${this.api}/friends/unblock`, { friendId });
  }

  requestFriend(friendId: string) {
    return this.http.post<{ id: string; status: string }>(`${this.api}/friends/request`, { friendId });
  }

  acceptFriend(friendId: string) {
    return this.http.post<{ id: string; status: string }>(`${this.api}/friends/accept`, { friendId });
  }

  declineFriendRequest(friendId: string) {
    return this.http.post<{ ok: true }>(`${this.api}/friends/decline`, { friendId });
  }

  revokeFriendRequest(friendId: string) {
    return this.http.post<{ ok: true }>(`${this.api}/friends/revoke`, { friendId });
  }

  removeFriend(friendId: string) {
    return this.http.delete<{ ok: boolean }>(`${this.api}/friends/${encodeURIComponent(friendId)}`);
  }

  listGroups() {
    return this.http.get<{ id: string; name: string; avatarUrl: string | null }[]>(`${this.api}/groups`);
  }

  createGroup(payload: { name: string; memberIds: string[] }) {
    return this.http.post<{ group: { id: string; name: string; avatarUrl: string | null }; conversationId: string }>(
      `${this.api}/groups`,
      payload,
    );
  }

  updateGroupName(groupId: string, name: string) {
    return this.http.patch<{ ok: true }>(`${this.api}/groups/${groupId}`, { name: name.trim() });
  }

  /** Полное удаление группы и чата. Только админ группы. */
  deleteGroup(groupId: string) {
    return this.http.delete<{ ok: true }>(`${this.api}/groups/${groupId}`);
  }

  getGroup(id: string) {
    return this.http.get<{
      id: string;
      name: string;
      avatarUrl: string | null;
      createdById: string;
      conversationId: string | null;
      inviteToken: string | null;
      members: { userId: string; role: string; joinedAt: string; user: (ApiUser & { username?: string | null }) | null }[];
    }>(`${this.api}/groups/${id}`);
  }

  addGroupMember(groupId: string, userId: string) {
    return this.http.post<{ ok: true }>(`${this.api}/groups/${groupId}/members`, { userId });
  }

  removeGroupMember(groupId: string, userId: string) {
    return this.http.delete<{ ok: true; groupDeleted: boolean }>(
      `${this.api}/groups/${groupId}/members/${userId}`,
    );
  }

  /** Вступить в группу по токену из ссылки-приглашения. */
  joinGroupByInvite(inviteToken: string) {
    return this.http.post<{ groupId: string; conversationId: string }>(`${this.api}/groups/join-invite`, {
      inviteToken: inviteToken.trim(),
    });
  }

  /** Обновить ссылку-приглашение (старая перестаёт работать). Только для админа группы. */
  regenerateGroupInviteLink(groupId: string) {
    return this.http.post<{ inviteToken: string }>(`${this.api}/groups/${groupId}/regenerate-invite`, {});
  }

  createRoomLink(conversationId: string) {
    return this.http.post<{ roomName: string }>(
      `${this.api}/conversations/${conversationId}/room`,
      {},
    );
  }

  /** Беседа, к которой привязана видеокомната (имя комнаты LiveKit). */
  getConversationIdByLivekitRoom(livekitRoomName: string) {
    const q = encodeURIComponent(livekitRoomName.trim());
    return this.http.get<{ conversationId: string }>(
      `${this.api}/conversations/by-livekit-room/${q}`,
    );
  }

  /** Убрать личный чат из списка (снимается только ваше участие). */
  removeSelfFromDirectConversation(conversationId: string) {
    return this.http.delete<{ ok: true }>(
      `${this.api}/conversations/${encodeURIComponent(conversationId)}/me`,
    );
  }

  createContentReport(payload: {
    targetType: 'group' | 'message';
    groupId: string;
    messageId?: string | null;
    conversationId?: string | null;
    reason: string;
    details?: string | null;
  }) {
    return this.http.post<ContentReportItem>(`${this.api}/reports`, payload);
  }

  listMyContentReportsPage(params: {
    tab: 'active' | 'history';
    limit?: number;
    cursor?: string | null;
  }) {
    let p = new HttpParams()
      .set('tab', params.tab)
      .set('limit', String(params.limit ?? 30));
    if (params.cursor) {
      p = p.set('cursor', params.cursor);
    }
    return this.http.get<MyContentReportsPage>(`${this.api}/reports/my`, {
      params: p,
    });
  }
}

