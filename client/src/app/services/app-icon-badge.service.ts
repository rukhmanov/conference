import { Injectable } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { Badge } from '@capawesome/capacitor-badge';
import type { ConversationListItem } from './chat-api.service';

@Injectable({ providedIn: 'root' })
export class AppIconBadgeService {
  private lastApplied = -1;
  /** Склеить пачку обновлений списка чатов, не дёргать native API десятки раз подряд. */
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlight = false;
  private pending: number | null = null;

  /** Сумма unread по списку диалогов (как в UI), без «Избранного». */
  totalUnreadFromConversationList(list: ConversationListItem[]): number {
    return list.reduce((sum, c) => {
      if (c.type === 'self') return sum;
      const u = c.unreadCount;
      if (typeof u !== 'number' || !Number.isFinite(u)) return sum;
      return sum + Math.max(0, Math.floor(u));
    }, 0);
  }

  async syncFromConversationList(list: ConversationListItem[]): Promise<void> {
    await this.syncFromUnreadTotal(
      this.totalUnreadFromConversationList(list),
    );
  }

  async syncFromUnreadTotal(total: number): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    const n = Math.max(0, Math.min(2_147_483_647, Math.floor(total)));
    if (this.debounceTimer != null) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.applyCount(n);
    }, 320);
  }

  private async applyCount(n: number): Promise<void> {
    if (n === this.lastApplied) return;
    if (this.inFlight) {
      this.pending = n;
      return;
    }
    this.inFlight = true;
    try {
      const supported = await Badge.isSupported();
      if (!supported.isSupported) return;
      await Badge.set({ count: n });
      this.lastApplied = n;
    } catch {
      // игнорируем — бейдж необязателен для работы чата
    } finally {
      this.inFlight = false;
      if (this.pending != null) {
        const next = this.pending;
        this.pending = null;
        if (next !== this.lastApplied) void this.applyCount(next);
      }
    }
  }

  async clear(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    if (this.debounceTimer != null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.pending = null;
    this.lastApplied = -1;
    try {
      const supported = await Badge.isSupported();
      if (!supported.isSupported) return;
      await Badge.clear();
    } catch {
      // без лога: выход из аккаунта и без бейдж-плагина
    }
  }
}
