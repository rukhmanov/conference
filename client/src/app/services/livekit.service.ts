import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../environments/environment';

export interface TokenResponse {
  token: string;
  serverUrl: string;
}

@Injectable({ providedIn: 'root' })
export class LivekitService {
  private api = environment.apiUrl;

  constructor(private http: HttpClient) {}

  /**
   * Запрашивает токен LiveKit у чат-бэкенда.
   * При skipAuth: true заголовок Authorization не добавляется (вход в комнату как гость).
   */
  getToken(
    roomName: string,
    participantIdentity: string,
    participantName?: string,
    options?: { skipAuth?: boolean }
  ) {
    const headers: Record<string, string> = {};
    if (options?.skipAuth) headers['X-Skip-Auth'] = 'true';
    return this.http.post<TokenResponse>(
      `${this.api}/livekit/token`,
      {
        roomName,
        participantIdentity,
        participantName: participantName ?? participantIdentity,
      },
      { headers: Object.keys(headers).length ? headers : undefined }
    );
  }
}
