import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

export interface MediaUploadResult {
  key: string;
  url: string;
  type: 'image' | 'video';
}

@Injectable({ providedIn: 'root' })
export class MediaService {
  private api = environment.apiUrl;

  constructor(private http: HttpClient) {}

  upload(file: File, conversationId?: string): Observable<MediaUploadResult> {
    const form = new FormData();
    form.append('file', file);
    if (conversationId) {
      form.append('conversationId', conversationId);
    }
    return this.http.post<MediaUploadResult>(`${this.api}/media/upload`, form);
  }
}
