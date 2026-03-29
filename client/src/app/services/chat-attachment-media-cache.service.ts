import { Injectable } from '@angular/core';

const DB_NAME = 'dialogium_attachment_media_v1';
const STORE = 'media';
const DB_VERSION = 1;
const MAX_ENTRIES = 480;

interface MediaRow {
  id: string;
  userId: string;
  mediaKey: string;
  blob: Blob;
  savedAt: number;
}

/**
 * Долговечный кэш вложений (image/video/voice) в IndexedDB.
 * Сообщения хранят только key; URL с токеном каждый раз новый — без кэша медиа
 * после перезапуска приложения снова идёт сеть. Этот сервис кэширует Blob по userId+key.
 */
@Injectable({ providedIn: 'root' })
export class ChatAttachmentMediaCacheService {
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  private openDb(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    this.dbPromise ??= new Promise((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onerror = () => resolve(null);
      req.onsuccess = () => resolve(req.result);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const s = db.createObjectStore(STORE, { keyPath: 'id' });
          s.createIndex('savedAt', 'savedAt', { unique: false });
          s.createIndex('userId', 'userId', { unique: false });
        }
      };
    });
    return this.dbPromise;
  }

  private static rowId(userId: string, mediaKey: string): string {
    return `${userId}::${mediaKey}`;
  }

  async getMany(userId: string, mediaKeys: string[]): Promise<Map<string, Blob>> {
    const out = new Map<string, Blob>();
    if (!mediaKeys.length) return out;
    const db = await this.openDb();
    if (!db) return out;
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE, 'readonly');
        const store = tx.objectStore(STORE);
        let pending = mediaKeys.length;
        const doneOne = (): void => {
          if (--pending <= 0) resolve();
        };
        for (const k of mediaKeys) {
          const req = store.get(ChatAttachmentMediaCacheService.rowId(userId, k));
          req.onsuccess = () => {
            const row = req.result as MediaRow | undefined;
            if (row?.blob?.size) out.set(k, row.blob);
            doneOne();
          };
          req.onerror = () => doneOne();
        }
      });
    } catch {
      /* ignore */
    }
    return out;
  }

  async put(userId: string, mediaKey: string, blob: Blob): Promise<void> {
    if (!blob?.size) return;
    const db = await this.openDb();
    if (!db) return;
    try {
      const row: MediaRow = {
        id: ChatAttachmentMediaCacheService.rowId(userId, mediaKey),
        userId,
        mediaKey,
        blob,
        savedAt: Date.now(),
      };
      await new Promise<void>((resolve, reject) => {
        const tx = db!.transaction(STORE, 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.objectStore(STORE).put(row);
      });
      await this.evictIfOverLimit(db);
    } catch {
      /* quota / private mode */
    }
  }

  private async evictIfOverLimit(db: IDBDatabase): Promise<void> {
    try {
      const count = await new Promise<number>((res) => {
        const tx = db.transaction(STORE, 'readonly');
        const r = tx.objectStore(STORE).count();
        r.onsuccess = () => res(r.result);
        r.onerror = () => res(0);
      });
      if (count <= MAX_ENTRIES) return;
      const toRemove = count - MAX_ENTRIES + 32;
      let removed = 0;
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE, 'readwrite');
        const idx = tx.objectStore(STORE).index('savedAt');
        const cur = idx.openCursor();
        cur.onsuccess = () => {
          const c = cur.result;
          if (!c || removed >= toRemove) {
            resolve();
            return;
          }
          c.delete();
          removed++;
          c.continue();
        };
        cur.onerror = () => resolve();
      });
    } catch {
      /* ignore */
    }
  }

  async clearForUser(userId: string): Promise<void> {
    const db = await this.openDb();
    if (!db) return;
    try {
      await new Promise<void>((resolve) => {
        const tx = db!.transaction(STORE, 'readwrite');
        const idx = tx.objectStore(STORE).index('userId');
        const cur = idx.openCursor(IDBKeyRange.only(userId));
        cur.onsuccess = () => {
          const c = cur.result;
          if (!c) {
            resolve();
            return;
          }
          c.delete();
          c.continue();
        };
        cur.onerror = () => resolve();
      });
    } catch {
      /* ignore */
    }
  }
}
