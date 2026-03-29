import { Capacitor } from '@capacitor/core';

function isLoopbackHostname(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]'
  );
}

function signalHostIsLocalToDevMachine(hostname: string): boolean {
  return isLoopbackHostname(hostname) || hostname === 'livekit';
}

/**
 * SPA на localhost, а в ответе /livekit/token — wss://parsefal.ru и т.п. из PUBLIC_APP_URL:
 * браузер ходит на чужой origin → CORS на /rtc/v1/validate и обрыв WS.
 * Для локальной разработки всегда ведём сигналинг на livekit-server --dev.
 */
export function coalesceLiveKitWebSocketUrl(serverUrl: string): string {
  const raw = serverUrl?.trim();
  if (!raw) return serverUrl;
  if (typeof window === 'undefined' || !window.location?.hostname) return serverUrl;

  /**
   * В Capacitor origin вида `capacitor://localhost` (или `http://localhost` на Android),
   * но это не «SPA на десктопном localhost». Подмена на ws://localhost:7880 ломает
   * подключение к продовому LiveKit (ServerUnreachable / ws 1006).
   */
  if (Capacitor.isNativePlatform()) {
    return serverUrl;
  }

  const pageHost = window.location.hostname;
  try {
    const u = new URL(raw);
    if (isLoopbackHostname(pageHost) && !signalHostIsLocalToDevMachine(u.hostname)) {
      return 'ws://localhost:7880';
    }
    if (u.hostname === 'conference.parsefal.ru') {
      const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
      return `${scheme}://${window.location.host}`;
    }
  } catch {
    return serverUrl;
  }
  return serverUrl;
}
