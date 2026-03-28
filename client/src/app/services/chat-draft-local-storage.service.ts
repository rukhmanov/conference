import { Injectable } from '@angular/core';

const KEY_PREFIX = 'dialogium_chat_draft_v1:';

@Injectable({ providedIn: 'root' })
export class ChatDraftLocalStorageService {
  load(conversationId: string): string {
    if (!conversationId || typeof localStorage === 'undefined') return '';
    try {
      return localStorage.getItem(KEY_PREFIX + conversationId) ?? '';
    } catch {
      return '';
    }
  }

  save(conversationId: string, text: string): void {
    if (!conversationId || typeof localStorage === 'undefined') return;
    try {
      if (!text.trim()) {
        localStorage.removeItem(KEY_PREFIX + conversationId);
        return;
      }
      localStorage.setItem(KEY_PREFIX + conversationId, text);
    } catch {
      /* quota / private mode */
    }
  }

  remove(conversationId: string): void {
    if (!conversationId || typeof localStorage === 'undefined') return;
    try {
      localStorage.removeItem(KEY_PREFIX + conversationId);
    } catch {
      /* ignore */
    }
  }

  /** Удалить все сохранённые черновики (например при выходе из аккаунта). */
  clearAll(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith(KEY_PREFIX)) toRemove.push(k);
      }
      for (const k of toRemove) {
        localStorage.removeItem(k);
      }
    } catch {
      /* приватный режим, квота */
    }
  }
}
