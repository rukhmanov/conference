// Подставляется при сборке Docker (ARG API_BASE, FRONTEND_ORIGIN)
const FRONTEND_ORIGIN = '__FRONTEND_ORIGIN__';
const API_BASE = '__API_BASE__';
const API_URL = `${API_BASE}/api`;

export const environment = {
  production: true,
  socketTrafficLog: false,
  apiUrl: API_URL,
  authApiUrl: API_URL,
  socketUrl: API_BASE,
  socketTransportOrder: ['websocket', 'polling'] as ('polling' | 'websocket')[],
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
      mobile: 'dialogium://auth/yandex-callback',
    },
    authUrl: 'https://oauth.yandex.ru/authorize',
    tokenUrl: `${API_URL}/auth/yandex/token`,
    userInfoUrl: `${API_URL}/auth/yandex/userinfo`,
    scopes: 'login:email login:info login:avatar login:birthday login:default_phone',
  },
};
