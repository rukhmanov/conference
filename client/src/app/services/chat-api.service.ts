import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { firstValueFrom, Observable, of } from 'rxjs';
import { catchError, finalize, map, shareReplay, tap } from 'rxjs/operators';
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

/** Совпадение глобального поиска по сообщениям (`GET /conversations/search/messages`). */
export interface GlobalMessageSearchHit {
  id: string;
  conversationId: string;
  senderId: string;
  content: string;
  createdAt: string;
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
  /** Кэш профиля чата на время жизни текущего `auth_token`. */
  private chatLoadMeToken: string | null = null;
  private chatLoadMe: MeResponse | null = null;
  /** Схлопывание параллельных GET /users/me до первого ответа. */
  private getMeInFlight$: Observable<MeResponse | null> | null = null;

  constructor(private http: HttpClient) {}

  private authTokenSnapshot(): string | null {
    return typeof localStorage !== 'undefined' ? localStorage.getItem('auth_token') : null;
  }

  /** Сброс кеша при выходе или смене токена. */
  resetMeCache(): void {
    this.chatLoadMeToken = null;
    this.chatLoadMe = null;
    this.getMeInFlight$ = null;
  }

  private syncCacheTokenOrClear(): void {
    const token = this.authTokenSnapshot();
    if (this.chatLoadMeToken !== token) {
      this.chatLoadMeToken = null;
      this.chatLoadMe = null;
      this.getMeInFlight$ = null;
    }
  }

  private putMeInCache(me: MeResponse | null): void {
    const token = this.authTokenSnapshot();
    if (!token || !me?.id) return;
    this.chatLoadMeToken = token;
    this.chatLoadMe = me;
  }

  syncMe() {
    return this.http.post<MeResponse>(`${this.api}/users/sync`, {}).pipe(tap((me) => this.putMeInCache(me)));
  }

  /**
   * Один сетевой GET на текущий токен (параллельные подписчики делят один запрос);
   * повторные обращения — из кеша после первого успешного ответа.
   */
  getMe(): Observable<MeResponse | null> {
    this.syncCacheTokenOrClear();
    const token = this.authTokenSnapshot();
    if (token && token === this.chatLoadMeToken && this.chatLoadMe != null) {
      return of(this.chatLoadMe);
    }
    if (this.getMeInFlight$) {
      return this.getMeInFlight$;
    }
    this.getMeInFlight$ = this.http.get<MeResponse | null>(`${this.api}/users/me`).pipe(
      tap((me) => this.putMeInCache(me)),
      catchError(() => of(null)),
      finalize(() => {
        this.getMeInFlight$ = null;
      }),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    return this.getMeInFlight$;
  }

  /** Алиас для чата: тот же кеш и дедуп, что и {@link getMe}. */
  getMeForChatLoad(): Observable<MeResponse | null> {
    return this.getMe();
  }

  /**
   * Та же последовательность, что в authGuard: sync затем me.
   * Используется гостевым гардом и экраном входа, чтобы не гонять в чат без профиля.
   */
  async loadMeAfterSync(): Promise<MeResponse | null> {
    const synced = await firstValueFrom(this.syncMe().pipe(catchError(() => of(null)))).catch(() => null);
    if (synced?.id) {
      return synced;
    }
    return await firstValueFrom(
      this.getMe().pipe(
        catchError(() => of(null)),
        map((m) => m ?? null),
      ),
    ).catch(() => null);
  }

  patchMe(payload: { bio: string | null }) {
    return this.http
      .patch<MeResponse>(`${this.api}/users/me`, payload)
      .pipe(tap((me) => this.putMeInCache(me)));
  }

  deleteAccount() {
    return this.http.delete<void>(`${this.api}/users/me`).pipe(
      tap(() => {
        this.resetMeCache();
      }),
    );
  }

  checkUsername(username: string) {
    return this.http.get<{ available: boolean }>(`${this.api}/users/check-username`, {
      params: { username: username.trim().toLowerCase() },
    });
  }

  completeRegistration(username: string) {
    return this.http
      .post<MeResponse>(`${this.api}/users/complete-registration`, {
        username: username.trim().toLowerCase(),
      })
      .pipe(tap((me) => this.putMeInCache(me)));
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

  getConversationDraft(conversationId: string) {
    return this.http.get<{ text: string; updatedAt: string }>(
      `${this.api}/conversations/${encodeURIComponent(conversationId)}/draft`,
    );
  }

  putConversationDraft(conversationId: string, text: string) {
    return this.http.put<{ text: string; updatedAt: string }>(
      `${this.api}/conversations/${encodeURIComponent(conversationId)}/draft`,
      { text },
    );
  }

  searchMessagesGlobal(q: string, limit = 25): Observable<GlobalMessageSearchHit[]> {
    const params = new HttpParams().set('q', q).set('limit', String(limit));
    return this.http
      .get<{ results: GlobalMessageSearchHit[] }>(`${this.api}/conversations/search/messages`, { params })
      .pipe(map((r) => r.results ?? []));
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

  /** Сохранённые сообщения (избранное). */
  listSavedMessages(limit?: number) {
    let params = new HttpParams();
    if (limit != null && Number.isFinite(limit)) {
      params = params.set('limit', String(limit));
    }
    return this.http.get<{
      items: Array<{
        messageId: string;
        conversationId: string;
        senderId: string;
        seq: number;
        preview: string;
        savedAt: string;
      }>;
    }>(`${this.api}/saved-messages`, { params });
  }

  getSavedMessageStatus(messageId: string) {
    return this.http.get<{ saved: boolean }>(
      `${this.api}/saved-messages/by-message/${encodeURIComponent(messageId)}`,
    );
  }

  saveMessageById(messageId: string) {
    return this.http.post<{ saved: true }>(`${this.api}/saved-messages`, {
      messageId,
    });
  }

  unsaveMessageById(messageId: string) {
    return this.http.delete<void>(
      `${this.api}/saved-messages/${encodeURIComponent(messageId)}`,
    );
  }
}

