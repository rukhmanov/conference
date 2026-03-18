import { Injectable } from '@nestjs/common';

export interface ChunkedUploadSession {
  uploadId: string;
  key: string;
  contentType: string;
  userId: string;
  /** Временная директория с файлами partIndex.chunk */
  tempDirPath: string;
  /** Уже принятые partIndex (0-based). */
  receivedPartIndices: number[];
  createdAt: number;
}

const TTL_MS = 24 * 60 * 60 * 1000; // 24 часа

@Injectable()
export class ChunkedUploadStore {
  private readonly sessions = new Map<string, ChunkedUploadSession>();

  set(
    sessionId: string,
    data: Omit<ChunkedUploadSession, 'uploadId' | 'createdAt'>,
  ): void {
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

  addPartIndex(sessionId: string, partIndex: number): boolean {
    const s = this.sessions.get(sessionId);
    if (!s) return false;
    if (!s.receivedPartIndices.includes(partIndex)) {
      s.receivedPartIndices.push(partIndex);
    }
    return true;
  }

  delete(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  cleanup(): void {
    const now = Date.now();
    for (const [id, s] of this.sessions.entries()) {
      if (now - s.createdAt > TTL_MS) this.sessions.delete(id);
    }
  }
}
