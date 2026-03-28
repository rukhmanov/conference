import { Capacitor } from '@capacitor/core';

/** Прод (веб и натив); нативное приложение всегда ходит сюда, даже при dev-сборке. */
const PROD_ORIGIN = 'https://parsefal.ru';

const DEV_API_BASE = 'http://localhost:3000';
const DEV_CHAT_ORIGIN = 'http://localhost:8100';

/** В браузере на десктопе — false; в Capacitor iOS/Android — true */
const isNativeCap =
  typeof window !== 'undefined' && Capacitor.isNativePlatform();

const API_BASE = isNativeCap ? PROD_ORIGIN : DEV_API_BASE;
const API_URL = `${API_BASE}/api`;

export const environment = {
  production: false,
  /** Цветные логи сокета в DevTools (→ OUT / ← IN / ACK ✓✗). В проде выключено в environment.prod. */
  socketTrafficLog: true,
  /** API (авторизация, чат, LiveKit) */
  apiUrl: API_URL,
  authApiUrl: API_URL,
  socketUrl: API_BASE,
  /**
   * Локальный бэк: сначала polling — меньше зависаний, если ws:// падает при рестарте.
   * Нативное приложение к проду — сначала websocket.
   */
  socketTransportOrder: (isNativeCap
    ? (['websocket', 'polling'] as const)
    : (['polling', 'websocket'] as const)) as ('polling' | 'websocket')[],
  chatAppUrl: isNativeCap ? `${PROD_ORIGIN}/chat` : `${DEV_CHAT_ORIGIN}/chat`,
  google: {
    clientId: '809158843383-ulf2effdrun23u0po96fgon7o27hk1tm.apps.googleusercontent.com',
    redirectUri: {
      web: isNativeCap
        ? `${PROD_ORIGIN}/auth/google-callback`
        : `${DEV_CHAT_ORIGIN}/auth/google-callback`,
      mobile: 'dialogium://auth/google-callback',
      ios: `${API_BASE}/api/auth/google/mobile-callback`,
      android: `${API_BASE}/api/auth/google/mobile-callback`,
    },
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: `${API_URL}/auth/google/token`,
    userInfoUrl: `${API_URL}/auth/google/userinfo`,
    scopes: 'openid email profile',
  },
  yandex: {
    clientId: '043101fe4b31450cad5e3215c18512f2',
    redirectUri: {
      web: isNativeCap
        ? `${PROD_ORIGIN}/auth/yandex-callback`
        : `${DEV_CHAT_ORIGIN}/auth/yandex-callback`,
      mobile: isNativeCap
        ? `${PROD_ORIGIN}/auth/mobile-yandex-bridge`
        : 'dialogium://auth/yandex-callback',
    },
    authUrl: 'https://oauth.yandex.ru/authorize',
    tokenUrl: `${API_URL}/auth/yandex/token`,
    userInfoUrl: `${API_URL}/auth/yandex/userinfo`,
    scopes: 'login:email login:info login:avatar login:birthday login:default_phone',
  },
};
