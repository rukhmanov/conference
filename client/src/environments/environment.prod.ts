// Продакшен: один домен parsefal.ru, разделы /chat и /conference.
const FRONTEND_ORIGIN = 'https://parsefal.ru';
const API_BASE = FRONTEND_ORIGIN;
const API_URL = `${API_BASE}/api`;

export const environment = {
  production: true,
  socketTrafficLog: false,
  apiUrl: API_URL,
  authApiUrl: API_URL,
  socketUrl: API_BASE,
  socketTransportOrder: ['websocket', 'polling'] as ('polling' | 'websocket')[],
  /** URL раздела чата (для редиректа профиля из конференции) */
  chatAppUrl: `${FRONTEND_ORIGIN}/chat`,
  google: {
    clientId: '809158843383-ulf2effdrun23u0po96fgon7o27hk1tm.apps.googleusercontent.com',
    redirectUri: {
      web: `${FRONTEND_ORIGIN}/auth/google-callback`,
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
      web: `${FRONTEND_ORIGIN}/auth/yandex-callback`,
      mobile: `${FRONTEND_ORIGIN}/auth/mobile-yandex-bridge`,
    },
    authUrl: 'https://oauth.yandex.ru/authorize',
    tokenUrl: `${API_URL}/auth/yandex/token`,
    userInfoUrl: `${API_URL}/auth/yandex/userinfo`,
    scopes: 'login:email login:info login:avatar login:birthday login:default_phone',
  },
};
