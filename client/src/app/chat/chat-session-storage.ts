/**
 * Стабильный id владельца кэша чата на этом устройстве (после /auth/me и логина).
 * Нужен для OAuth, где `current_user` не кладётся в localStorage.
 */
export const CHAT_SESSION_USER_ID_KEY = 'dialogium_chat_session_user_id_v1';

export const CONVERSATION_LIST_STORAGE_PREFIX = 'dialogium_conv_list_v1:';
export const CONTACTS_STORE_STORAGE_PREFIX = 'dialogium_contacts_store_v1:';
export const THREAD_CACHE_STORAGE_PREFIX = 'dialogium_chat_thread_cache_v2:';

export function readChatSessionOwnerUserId(): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const sid = localStorage.getItem(CHAT_SESSION_USER_ID_KEY);
    if (sid) return sid;
    const raw = localStorage.getItem('current_user');
    if (raw) {
      const u = JSON.parse(raw) as { id?: string };
      if (u?.id) return u.id;
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function writeChatSessionOwnerUserId(userId: string): void {
  if (!userId || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(CHAT_SESSION_USER_ID_KEY, userId);
  } catch {
    /* quota */
  }
}

export function clearChatSessionOwnerUserId(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(CHAT_SESSION_USER_ID_KEY);
  } catch {
    /* ignore */
  }
}
