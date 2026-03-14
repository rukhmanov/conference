import { Injectable } from '@nestjs/common';

export interface ChunkedUploadSession {
  uploadId: string;
  s3UploadId: string;
  key: string;
  contentType: string;
  userId: string;
  parts: { partNumber: number; etag: string }[];
  createdAt: number;
}

const TTL_MS = 24 * 60 * 60 * 1000; // 24 часа

@Injectable()
export class ChunkedUploadStore {
  private readonly sessions = new Map<string, ChunkedUploadSession>();

  set(sessionId: string, data: Omit<ChunkedUploadSession, 'uploadId' | 'createdAt'>): void {
    this.sessions.set(sessionId, {
      ...data,
      uploadId: sessionId,
      createdAt: Date.now(),
    });
  }

  get(sessionId: string): ChunkedUploadSession | undefined {
    const s = this.sessions.get(sessionId);
    if (!s) return undefined;
    if (Date.now() - s.createdAt > TTL_MS) {
      this.sessions.delete(sessionId);
      return undefined;
    }
    return s;
  }

  addPart(sessionId: string, partNumber: number, etag: string): boolean {
    const s = this.sessions.get(sessionId);
    if (!s) return false;
    const exists = s.parts.some((p) => p.partNumber === partNumber);
    if (!exists) s.parts.push({ partNumber, etag });
    return true;
  }

  delete(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  /** Периодическая очистка устаревших сессий (опционально). */
  cleanup(): void {
    const now = Date.now();
    for (const [id, s] of this.sessions.entries()) {
      if (now - s.createdAt > TTL_MS) this.sessions.delete(id);
    }
  }
}
