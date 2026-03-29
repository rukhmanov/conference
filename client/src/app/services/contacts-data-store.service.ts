import { Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { forkJoin } from 'rxjs';
import { finalize } from 'rxjs/operators';
import { ChatApiService, type ApiUser } from './chat-api.service';
import { ContactsRealtimeService } from './contacts-realtime.service';
import {
  CONTACTS_STORE_STORAGE_PREFIX,
  readChatSessionOwnerUserId,
} from '../chat/chat-session-storage';

const DEFAULT_FRESH_MS = 30_000;

export type FriendRequestRow = { friendshipId: string; from: ApiUser };
export type OutgoingRequestRow = { friendshipId: string; to: ApiUser };

/** Кеш контактов и заявок на уровне сессии (как ConversationListStore). */
@Injectable({ providedIn: 'root' })
export class ContactsDataStoreService {
  private api = inject(ChatApiService);
  private contactsRt = inject(ContactsRealtimeService);

  readonly friends = signal<ApiUser[]>([]);
  readonly requests = signal<FriendRequestRow[]>([]);
  readonly outgoing = signal<OutgoingRequestRow[]>([]);
  /** Скелетон только при первой подгрузке без данных в кеше. */
  listLoading = signal(false);

  private lastFetchAt = 0;
  private bootstrapInFlight = false;
  private enterRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private contactsHydratedForUserId: string | null = null;

  constructor() {
    this.contactsRt.contactsSync$.pipe(takeUntilDestroyed()).subscribe(() => {
      this.loadRequestsOnly();
    });
    if (typeof queueMicrotask !== 'undefined') {
      queueMicrotask(() => {
        const uid = readChatSessionOwnerUserId();
        if (uid) this.hydratePersistedIfNeeded(uid);
      });
    }
  }

  /** Один раз при входе в /chat/tabs, пока ни разу не тянули контакты. */
  bootstrapIfNeverLoaded(): void {
    if (this.lastFetchAt > 0) return;
    if (this.bootstrapInFlight) return;
    this.bootstrapInFlight = true;
    this.listLoading.set(true);
    this.fetchAll$().subscribe({
      next: ({ friends, incoming, outgoing }) => this.applyFull(friends, incoming, outgoing),
      error: () => {
        this.friends.set([]);
        this.requests.set([]);
        this.outgoing.set([]);
      },
      complete: () => {
        this.listLoading.set(false);
        this.bootstrapInFlight = false;
      },
    });
  }

  /**
   * При открытии экрана контактов: показать кеш; при свежести — тихий refetch; при первом заходе — дождаться bootstrap или загрузить.
   */
  ensureFreshOnContactsEnter(maxAgeMs = DEFAULT_FRESH_MS): void {
    if (this.lastFetchAt === 0) {
      if (this.bootstrapInFlight) {
        this.listLoading.set(true);
        this.scheduleEnterRetry(maxAgeMs);
        return;
      }
      this.listLoading.set(true);
      this.fetchAll$()
        .pipe(
          finalize(() => {
            this.listLoading.set(false);
          }),
        )
        .subscribe({
          next: ({ friends, incoming, outgoing }) => this.applyFull(friends, incoming, outgoing),
          error: () => {
            this.friends.set([]);
            this.requests.set([]);
            this.outgoing.set([]);
          },
        });
      return;
    }

    this.listLoading.set(false);
    if (Date.now() - this.lastFetchAt < maxAgeMs) {
      return;
    }
    this.refreshAllSilently();
  }

  /** Полная перезагрузка (после принятия заявки и т.п.). */
  refreshAll(showLoadingWhileEmpty = false): void {
    const showSkeleton =
      showLoadingWhileEmpty &&
      this.friends().length === 0 &&
      this.requests().length === 0 &&
      this.outgoing().length === 0;
    if (showSkeleton) this.listLoading.set(true);
    this.fetchAll$()
      .pipe(
        finalize(() => {
          if (showSkeleton) this.listLoading.set(false);
        }),
      )
      .subscribe({
        next: ({ friends, incoming, outgoing }) => this.applyFull(friends, incoming, outgoing),
        error: () => {},
      });
  }

  /**
   * @param persistedUserId — перед очисткой localStorage при выходе.
   */
  clear(persistedUserId?: string | null): void {
    const uid = persistedUserId !== undefined ? persistedUserId : readChatSessionOwnerUserId();
    this.friends.set([]);
    this.requests.set([]);
    this.outgoing.set([]);
    this.lastFetchAt = 0;
    this.contactsHydratedForUserId = null;
    this.listLoading.set(false);
    this.bootstrapInFlight = false;
    if (this.enterRetryTimer != null) {
      clearTimeout(this.enterRetryTimer);
      this.enterRetryTimer = null;
    }
    this.contactsRt.reset();
    if (uid && typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(CONTACTS_STORE_STORAGE_PREFIX + uid);
      } catch {
        /* ignore */
      }
    }
  }

  hydratePersistedIfNeeded(userId: string): void {
    if (!userId || this.contactsHydratedForUserId === userId) return;
    this.contactsHydratedForUserId = userId;
    if (typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(CONTACTS_STORE_STORAGE_PREFIX + userId);
      if (!raw) return;
      const p = JSON.parse(raw) as {
        friends?: ApiUser[];
        requests?: FriendRequestRow[];
        outgoing?: OutgoingRequestRow[];
        lastFetchAt?: number;
      };
      if (Array.isArray(p.friends)) this.friends.set(p.friends);
      if (Array.isArray(p.requests)) this.requests.set(p.requests);
      if (Array.isArray(p.outgoing)) this.outgoing.set(p.outgoing);
      if (typeof p.lastFetchAt === 'number' && p.lastFetchAt > 0) this.lastFetchAt = p.lastFetchAt;
      this.contactsRt.seedPendingCountsFromHttp(this.requests().length, this.outgoing().length);
    } catch {
      /* битый JSON */
    }
  }

  private scheduleEnterRetry(maxAgeMs: number): void {
    if (this.enterRetryTimer != null) return;
    this.enterRetryTimer = setTimeout(() => {
      this.enterRetryTimer = null;
      this.ensureFreshOnContactsEnter(maxAgeMs);
    }, 0);
  }

  private fetchAll$() {
    return forkJoin({
      friends: this.api.listFriends(),
      incoming: this.api.listFriendRequests(),
      outgoing: this.api.listOutgoingFriendRequests(),
    });
  }

  private applyFull(
    friends: ApiUser[] | null | undefined,
    incoming: FriendRequestRow[] | null | undefined,
    outgoing: OutgoingRequestRow[] | null | undefined,
  ): void {
    this.friends.set(friends ?? []);
    this.requests.set(incoming ?? []);
    this.outgoing.set(outgoing ?? []);
    this.contactsRt.seedPendingCountsFromHttp(
      (incoming ?? []).length,
      (outgoing ?? []).length,
    );
    this.lastFetchAt = Date.now();
    this.persistToStorage();
  }

  private persistToStorage(): void {
    const uid = readChatSessionOwnerUserId();
    if (!uid || typeof localStorage === 'undefined') return;
    if (this.friends().length === 0 && this.requests().length === 0 && this.outgoing().length === 0 && this.lastFetchAt === 0) {
      return;
    }
    try {
      localStorage.setItem(
        CONTACTS_STORE_STORAGE_PREFIX + uid,
        JSON.stringify({
          friends: this.friends(),
          requests: this.requests(),
          outgoing: this.outgoing(),
          lastFetchAt: this.lastFetchAt,
          savedAt: Date.now(),
        }),
      );
    } catch {
      /* quota */
    }
  }

  private refreshAllSilently(): void {
    this.fetchAll$().subscribe({
      next: ({ friends, incoming, outgoing }) => this.applyFull(friends, incoming, outgoing),
      error: () => {},
    });
  }

  private loadRequestsOnly(): void {
    forkJoin({
      incoming: this.api.listFriendRequests(),
      outgoing: this.api.listOutgoingFriendRequests(),
    }).subscribe({
      next: ({ incoming, outgoing }) => {
        this.requests.set(incoming ?? []);
        this.outgoing.set(outgoing ?? []);
        this.contactsRt.seedPendingCountsFromHttp(
          (incoming ?? []).length,
          (outgoing ?? []).length,
        );
        this.persistToStorage();
      },
      error: () => {},
    });
  }
}
