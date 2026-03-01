// Боевой бэкенд (chat.parsefal.ru)
const API_BASE = 'http://localhost:3000';
// const API_BASE = 'https://chat.parsefal.ru';
const API_URL = `${API_BASE}/api`;

export const environment = {
  production: false,
  /** URL API (авторизация и LiveKit — всё через Parsifal) */
  apiUrl: API_URL,
  authApiUrl: API_URL,
  /** Базовый URL для WebSocket (Socket.IO). Тот же хост, что и API, без /api */
  socketUrl: API_BASE,
  /** URL раздела чата (редирект профиля из конференции) */
  chatAppUrl: 'http://localhost:8100/chat',
  google: {
    clientId: '809158843383-ulf2effdrun23u0po96fgon7o27hk1tm.apps.googleusercontent.com',
    redirectUri: {
      web: 'http://localhost:8100/auth/google-callback',
      mobile: 'parsifal://auth/google-callback',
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
      web: 'http://localhost:8100/auth/yandex-callback',
      mobile: 'parsifal://auth/yandex-callback',
    },
    authUrl: 'https://oauth.yandex.ru/authorize',
    tokenUrl: `${API_URL}/auth/yandex/token`,
    userInfoUrl: `${API_URL}/auth/yandex/userinfo`,
    scopes: 'login:email login:info login:avatar login:birthday login:default_phone',
  },
};
