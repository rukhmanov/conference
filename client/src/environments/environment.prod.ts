// Продакшен: реальный бэкенд. НЕ использовать плейсхолдеры вроде your-parsifal-backend.com —
// иначе запросы (в т.ч. /api/livekit/token) уйдут не туда и Referrer/HTTPS будут ломаться.
const API_BASE = 'https://api.parsefal.ru';
const API_URL = `${API_BASE}/api`;
const FRONTEND_ORIGIN = 'https://parsefal.ru';

export const environment = {
  production: true,
  apiUrl: API_URL,
  authApiUrl: API_URL,
  google: {
    clientId: '809158843383-ulf2effdrun23u0po96fgon7o27hk1tm.apps.googleusercontent.com',
    redirectUri: {
      web: `${FRONTEND_ORIGIN}/google-callback`,
      mobile: 'parsifal://google-callback',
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
      web: `${FRONTEND_ORIGIN}/yandex-callback`,
      mobile: 'parsifal://yandex-callback',
    },
    authUrl: 'https://oauth.yandex.ru/authorize',
    tokenUrl: `${API_URL}/auth/yandex/token`,
    userInfoUrl: `${API_URL}/auth/yandex/userinfo`,
    scopes: 'login:email login:info login:avatar login:birthday login:default_phone',
  },
};
