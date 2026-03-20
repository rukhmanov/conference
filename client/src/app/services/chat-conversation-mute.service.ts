import { Injectable, signal } from '@angular/core';

const STORAGE_KEY = 'chat_conversation_muted_ids';

@Injectable({ providedIn: 'root' })
export class ChatConversationMuteService {
  /** ID диалогов без звука и без учёта в заголовке вкладки. */
  readonly mutedIds = signal<ReadonlySet<string>>(this.load());

  isMuted(conversationId: string): boolean {
    return this.mutedIds().has(conversationId);
  }

  setMuted(conversationId: string, muted: boolean): void {
    const next = new Set(this.mutedIds());
    if (muted) next.add(conversationId);
    else next.delete(conversationId);
    this.mutedIds.set(next);
    this.persist(next);
  }

  /** @returns true если после вызова звук выключен */
  toggle(conversationId: string): boolean {
    const muted = !this.isMuted(conversationId);
    this.setMuted(conversationId, muted);
    return muted;
  }

  private load(): ReadonlySet<string> {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return new Set();
      return new Set(parsed.filter((x): x is string => typeof x === 'string' && x.length > 0));
    } catch {
      return new Set();
    }
  }

  private persist(ids: Set<string>): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
    } catch {
      /* ignore */
    }
  }
}
