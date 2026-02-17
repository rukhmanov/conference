// Один бэкенд Parsifal: авторизация + LiveKit токен
const API_URL = 'http://localhost:3000/api';

export const environment = {
  production: false,
  /** URL API (авторизация и LiveKit — всё через Parsifal) */
  apiUrl: API_URL,
  authApiUrl: API_URL,
  /** URL чат-приложения (профили пользователей открываются там) */
  chatAppUrl: 'http://localhost:4200',
  google: {
    clientId: '809158843383-ulf2effdrun23u0po96fgon7o27hk1tm.apps.googleusercontent.com',
    redirectUri: {
      web: 'http://localhost:8100/google-callback',
      mobile: 'parsifal://google-callback',
      ios: `${API_URL.replace('/api', '')}/api/auth/google/mobile-callback`,
      android: `${API_URL.replace('/api', '')}/api/auth/google/mobile-callback`,
    },
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: `${API_URL}/auth/google/token`,
    userInfoUrl: `${API_URL}/auth/google/userinfo`,
    scopes: 'openid email profile',
  },
  yandex: {
    clientId: '043101fe4b31450cad5e3215c18512f2',
    redirectUri: {
      web: 'http://localhost:8100/yandex-callback',
      mobile: 'parsifal://yandex-callback',
    },
    authUrl: 'https://oauth.yandex.ru/authorize',
    tokenUrl: `${API_URL}/auth/yandex/token`,
    userInfoUrl: `${API_URL}/auth/yandex/userinfo`,
    scopes: 'login:email login:info login:avatar login:birthday login:default_phone',
  },
};
