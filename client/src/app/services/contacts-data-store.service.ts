import { Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { forkJoin } from 'rxjs';
import { finalize } from 'rxjs/operators';
import { ChatApiService, type ApiUser } from './chat-api.service';
import { ContactsRealtimeService } from './contacts-realtime.service';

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

  constructor() {
    this.contactsRt.contactsSync$.pipe(takeUntilDestroyed()).subscribe(() => {
      this.loadRequestsOnly();
    });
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
      this.refreshAllSilently();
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

  clear(): void {
    this.friends.set([]);
    this.requests.set([]);
    this.outgoing.set([]);
    this.lastFetchAt = 0;
    this.listLoading.set(false);
    this.bootstrapInFlight = false;
    if (this.enterRetryTimer != null) {
      clearTimeout(this.enterRetryTimer);
      this.enterRetryTimer = null;
    }
    this.contactsRt.reset();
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
      },
      error: () => {},
    });
  }
}
