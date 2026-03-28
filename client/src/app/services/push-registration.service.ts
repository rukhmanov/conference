import { Injectable, NgZone, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import type { ActionPerformed } from '@capacitor/push-notifications';
import { Badge } from '@capawesome/capacitor-badge';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

/** Достаёт id чата и сообщения из payload APNs/FCM (корень userInfo или вложенный `data`). */
function targetFromPushPayload(data: unknown): { conversationId: string; messageId: string } | null {
  const pick = (o: Record<string, unknown>): { conversationId: string; messageId: string } | null => {
    const c = o['conversationId'];
    const m = o['messageId'];
    const conversationId = typeof c === 'string' ? c.trim() : '';
    const messageId = typeof m === 'string' ? m.trim() : '';
    if (conversationId && messageId) return { conversationId, messageId };
    return null;
  };
  if (!data || typeof data !== 'object') return null;
  const root = data as Record<string, unknown>;
  const fromRoot = pick(root);
  if (fromRoot) return fromRoot;
  const inner = root['data'];
  if (inner && typeof inner === 'object') return pick(inner as Record<string, unknown>);
  return null;
}

const STORAGE_KEY = 'dialogium_push_device_token';

/**
 * Регистрация device token на бэкенде (APNs / будущий FCM) только на нативных платформах.
 */
@Injectable({ providedIn: 'root' })
export class PushRegistrationService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly zone = inject(NgZone);

  private listenersReady = false;
  private registerInFlight: Promise<void> | null = null;
  /** Склеить всплеск вызовов (currentUser$, app init) в один проход регистрации. */
  private tryRegisterDebounce: ReturnType<typeof setTimeout> | null = null;

  /**
   * Снять токен с бэкенда, пока ещё есть JWT (вызывать до очистки auth).
   */
  async unregisterFromBackend(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    const deviceToken = localStorage.getItem(STORAGE_KEY);
    const jwt = localStorage.getItem('auth_token');
    if (!deviceToken || !jwt) {
      localStorage.removeItem(STORAGE_KEY);
      return;
    }
    try {
      await firstValueFrom(
        this.http.delete(`${environment.apiUrl}/push/devices`, {
          body: { token: deviceToken },
        }),
      );
    } catch {
      // игнорируем — выходим из приложения в любом случае
    }
    localStorage.removeItem(STORAGE_KEY);
    try {
      await PushNotifications.unregister();
    } catch {
      // нет регистрации — ок
    }
  }

  /**
   * Запрос прав, регистрация в OS и POST /api/push/devices (Bearer из interceptor).
   */
  tryRegister(): Promise<void> {
    if (!Capacitor.isNativePlatform()) {
      return Promise.resolve();
    }
    if (!localStorage.getItem('auth_token')) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      if (this.tryRegisterDebounce != null) {
        clearTimeout(this.tryRegisterDebounce);
      }
      this.tryRegisterDebounce = setTimeout(() => {
        this.tryRegisterDebounce = null;
        void this.runRegisterWork().finally(() => resolve());
      }, 550);
    });
  }

  private async runRegisterWork(): Promise<void> {
    if (this.registerInFlight) return this.registerInFlight;
    this.registerInFlight = this.doRegister().finally(() => {
      this.registerInFlight = null;
    });
    return this.registerInFlight;
  }

  private ensureListeners(): void {
    if (this.listenersReady) return;
    this.listenersReady = true;

    void PushNotifications.addListener('registration', (ev) => {
      const v = ev.value?.trim();
      if (v) {
        console.info('[push] APNs token received, len=', v.length);
      } else {
        console.warn('[push] registration event with empty token');
      }
      void this.sendTokenToBackend(ev.value);
    });

    void PushNotifications.addListener('registrationError', (err) => {
      console.warn('[push] registrationError', err.error);
    });

    void PushNotifications.addListener('pushNotificationReceived', (n) => {
      const b = n.badge;
      if (typeof b !== 'number' || !Number.isFinite(b)) return;
      void (async () => {
        try {
          const supported = await Badge.isSupported();
          if (!supported.isSupported) return;
          await Badge.set({ count: Math.max(0, Math.floor(b)) });
        } catch {
          // noop
        }
      })();
    });

    void PushNotifications.addListener('pushNotificationActionPerformed', (event: ActionPerformed) => {
      if (event.actionId !== 'tap') return;
      const raw = event.notification?.data;
      const target = targetFromPushPayload(raw);
      if (!target) return;

      this.zone.run(() => {
        void this.router.navigate(['/chat/tabs/chats', target.conversationId], {
          queryParams: { messageId: target.messageId },
        });
      });
    });
  }

  private async doRegister(): Promise<void> {
    this.ensureListeners();

    let status = await PushNotifications.checkPermissions();
    if (status.receive === 'prompt') {
      status = await PushNotifications.requestPermissions();
    }
    if (status.receive !== 'granted') {
      return;
    }

    const cached = localStorage.getItem(STORAGE_KEY)?.trim();
    if (cached) {
      void this.sendTokenToBackend(cached);
    }

    await PushNotifications.register();
  }

  private async sendTokenToBackend(token: string): Promise<void> {
    const t = token?.trim();
    if (!t || !localStorage.getItem('auth_token')) return;

    localStorage.setItem(STORAGE_KEY, t);

    const platform =
      Capacitor.getPlatform() === 'android' ? 'android' : 'ios';

    try {
      await firstValueFrom(
        this.http.post(`${environment.apiUrl}/push/devices`, {
          token: t,
          platform,
        }),
      );
      console.info('[push] device token registered on server', { platform });
    } catch (e) {
      console.warn('[push] failed to register token on server', e);
    }
  }
}
