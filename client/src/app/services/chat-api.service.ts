import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../environments/environment';

export interface ApiUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  username?: string | null;
}

export interface MeResponse extends ApiUser {
  username: string | null;
  needsRegistration: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationListItem {
  id: string;
  type: 'direct' | 'group';
  title: string;
  avatarUrl: string | null;
  otherUserId?: string | null;
  groupId?: string | null;
  lastMessage?: { id: string; content: string; createdAt: string; senderId: string } | null;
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
    return this.http.get<ApiUser & { username: string }>(`${this.api}/users/by-username/${encodeURIComponent(username)}`);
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

  requestFriend(friendId: string) {
    return this.http.post<{ id: string; status: string }>(`${this.api}/friends/request`, { friendId });
  }

  acceptFriend(friendId: string) {
    return this.http.post<{ id: string; status: string }>(`${this.api}/friends/accept`, { friendId });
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
    return this.http.delete<{ ok: true }>(`${this.api}/groups/${groupId}/members/${userId}`);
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

  listConversations() {
    return this.http.get<ConversationListItem[]>(`${this.api}/conversations`);
  }

  createDirectConversation(otherUserId: string) {
    return this.http.post<{ id: string }>(`${this.api}/conversations/direct`, { otherUserId });
  }

  getConversation(id: string) {
    return this.http.get(`${this.api}/conversations/${id}`);
  }

  listMessages(conversationId: string, params?: { before?: string; limit?: number }) {
    return this.http.get<
      { id: string; conversationId: string; senderId: string; content: string; createdAt: string }[]
    >(`${this.api}/conversations/${conversationId}/messages`, {
      params: {
        ...(params?.before ? { before: params.before } : {}),
        ...(params?.limit ? { limit: String(params.limit) } : {}),
      },
    });
  }

  sendMessage(conversationId: string, content: string) {
    return this.http.post<{ id: string; conversationId: string; senderId: string; content: string; createdAt: string }>(
      `${this.api}/conversations/${conversationId}/messages`,
      { content },
    );
  }

  markAsRead(conversationId: string) {
    return this.http.post<{ lastReadAt: string }>(
      `${this.api}/conversations/${conversationId}/read`,
      {},
    );
  }

  createRoomLink(conversationId: string) {
    return this.http.post<{ roomName: string; joinUrl: string; expiresAt: string }>(
      `${this.api}/conversations/${conversationId}/room`,
      {},
    );
  }
}

