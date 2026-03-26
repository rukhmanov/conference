import { Injectable } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { Badge } from '@capawesome/capacitor-badge';
import type { ConversationListItem } from './chat-api.service';

@Injectable({ providedIn: 'root' })
export class AppIconBadgeService {
  private lastApplied = -1;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  /** Последний запрошенный счётчик в «окне» debounce — при flush берём его, без очереди pending/inFlight. */
  private lastRequested: number | null = null;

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
    this.lastRequested = n;
    if (this.debounceTimer != null) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.flushToLatest();
    }, 150);
  }

  /** Синхронизирует с `lastRequested`; пока идёт await native, счётчик мог измениться — догоняем в цикле. */
  private async flushToLatest(): Promise<void> {
    let target = this.lastRequested;
    if (target == null) return;
    while (target !== this.lastApplied) {
      try {
        const supported = await Badge.isSupported();
        if (!supported.isSupported) return;
        await Badge.set({ count: target });
        this.lastApplied = target;
      } catch {
        return;
      }
      const newer = this.lastRequested;
      if (newer == null || newer === this.lastApplied) break;
      target = newer;
    }
  }

  async clear(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    if (this.debounceTimer != null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.lastRequested = null;
    this.lastApplied = -1;
    try {
      const supported = await Badge.isSupported();
      if (!supported.isSupported) return;
      await Badge.clear();
    } catch {
    }
  }
}
