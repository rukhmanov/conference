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
   * Authorization: Bearer <JWT> добавляется интерцептором (тот же JWT от Parsifal).
   */
  getToken(roomName: string, participantIdentity: string, participantName?: string) {
    return this.http.post<TokenResponse>(`${this.api}/livekit/token`, {
      roomName,
      participantIdentity,
      participantName: participantName ?? participantIdentity,
    });
  }
}
