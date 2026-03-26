import { Injectable } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { Badge } from '@capawesome/capacitor-badge';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

const STORAGE_KEY = 'dialogium_push_device_token';
/** Пошаговая отладка: ищи в консоли WebView (Safari → Develop → устройство → приложение). */
const FLOW = '[push-flow]';

/**
 * Регистрация device token на бэкенде (APNs / будущий FCM) только на нативных платформах.
 */
@Injectable({ providedIn: 'root' })
export class PushRegistrationService {
  private listenersReady = false;
  private registerInFlight: Promise<void> | null = null;
  /** Склеить всплеск вызовов (currentUser$, app init) в один проход регистрации. */
  private tryRegisterDebounce: ReturnType<typeof setTimeout> | null = null;
  private registrationWatchdog: ReturnType<typeof setTimeout> | null = null;
  private gotApnsRegistrationThisAttempt = false;

  constructor(private readonly http: HttpClient) {}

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
      console.info(`${FLOW} step 1 skip: not native (browser has no APNs registration here)`);
      return Promise.resolve();
    }
    if (!localStorage.getItem('auth_token')) {
      console.info(`${FLOW} step 2 skip: no auth_token yet`);
      return Promise.resolve();
    }

    console.info(`${FLOW} step 3 schedule register (debounce 550ms)`);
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
    if (this.registerInFlight) {
      console.info(`${FLOW} step 4 skip: register already in flight`);
      return this.registerInFlight;
    }
    console.info(`${FLOW} step 4 run doRegister`);
    this.registerInFlight = this.doRegister().finally(() => {
      this.registerInFlight = null;
    });
    return this.registerInFlight;
  }

  private ensureListeners(): void {
    if (this.listenersReady) return;
    this.listenersReady = true;
    console.info(`${FLOW} step 5 PushNotifications listeners attached`);

    void PushNotifications.addListener('registration', (ev) => {
      this.gotApnsRegistrationThisAttempt = true;
      if (this.registrationWatchdog != null) {
        clearTimeout(this.registrationWatchdog);
        this.registrationWatchdog = null;
      }
      const v = ev.value?.trim();
      if (v) {
        console.info(`${FLOW} step 10 APNs registration event tokenLen=${v.length}`);
      } else {
        console.warn(`${FLOW} step 10 FAIL: registration event with empty token`);
      }
      void this.sendTokenToBackend(ev.value);
    });

    void PushNotifications.addListener('registrationError', (err) => {
      this.gotApnsRegistrationThisAttempt = true;
      if (this.registrationWatchdog != null) {
        clearTimeout(this.registrationWatchdog);
        this.registrationWatchdog = null;
      }
      console.warn(`${FLOW} step 11 FAIL: registrationError`, err);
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
  }

  private async doRegister(): Promise<void> {
    this.ensureListeners();

    let status = await PushNotifications.checkPermissions();
    console.info(`${FLOW} step 6 permissions after check receive=${status.receive}`);
    if (status.receive === 'prompt') {
      status = await PushNotifications.requestPermissions();
      console.info(`${FLOW} step 7 permissions after request receive=${status.receive}`);
    }
    if (status.receive !== 'granted') {
      console.warn(
        `${FLOW} step 8 FAIL: notifications not granted (receive=${status.receive}) — token will not be requested`,
      );
      return;
    }

    const cached = localStorage.getItem(STORAGE_KEY)?.trim();
    if (cached) {
      console.info(`${FLOW} step 9a resend cached token to API tokenLen=${cached.length}`);
      void this.sendTokenToBackend(cached);
    }

    console.info(`${FLOW} step 9b call PushNotifications.register() (await OS callback: step 10)`);
    this.gotApnsRegistrationThisAttempt = false;
    if (this.registrationWatchdog != null) {
      clearTimeout(this.registrationWatchdog);
    }
    if (typeof window !== 'undefined') {
      this.registrationWatchdog = window.setTimeout(() => {
        this.registrationWatchdog = null;
        if (!this.gotApnsRegistrationThisAttempt) {
          console.warn(
            `${FLOW} step 10 TIMEOUT: за 25s нет события registration — проверь AppDelegate (проброс токена APNs в Capacitor), устройство не симулятор без push, capability Push Notifications.`,
          );
        }
      }, 25_000);
    }
    await PushNotifications.register();
  }

  private async sendTokenToBackend(token: string): Promise<void> {
    const t = token?.trim();
    if (!t) {
      console.warn(`${FLOW} step 12 FAIL: empty token, not calling API`);
      return;
    }
    if (!localStorage.getItem('auth_token')) {
      console.warn(`${FLOW} step 13 FAIL: no auth_token — not calling API`);
      return;
    }

    localStorage.setItem(STORAGE_KEY, t);

    const platform =
      Capacitor.getPlatform() === 'android' ? 'android' : 'ios';

    const url = `${environment.apiUrl}/push/devices`;
    console.info(
      `${FLOW} step 14 POST ${url} platform=${platform} tokenLen=${t.length} (suffix …${t.slice(-8)})`,
    );

    try {
      await firstValueFrom(
        this.http.post(url, {
          token: t,
          platform,
        }),
      );
      console.info(`${FLOW} step 15 OK: server accepted push device (check DB push_device + backend logs)`);
    } catch (e) {
      if (e instanceof HttpErrorResponse) {
        console.warn(
          `${FLOW} step 16 FAIL: HTTP ${e.status} ${e.statusText}`,
          e.error,
        );
      } else {
        console.warn(`${FLOW} step 16 FAIL:`, e);
      }
    }
  }
}
