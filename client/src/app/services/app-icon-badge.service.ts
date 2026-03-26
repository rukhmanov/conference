import { Injectable } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { Badge } from '@capawesome/capacitor-badge';
import type { ConversationListItem } from './chat-api.service';

@Injectable({ providedIn: 'root' })
export class AppIconBadgeService {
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
    try {
      const supported = await Badge.isSupported();
      if (!supported.isSupported) return;
      const n = Math.max(0, Math.min(2_147_483_647, Math.floor(total)));
      await Badge.set({ count: n });
    } catch {
      // игнорируем — бейдж необязателен для работы чата
    }
  }

  async clear(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
      const supported = await Badge.isSupported();
      if (!supported.isSupported) return;
      await Badge.clear();
    } catch {
      // без лога: выход из аккаунта и без бейдж-плагина
    }
  }
}
