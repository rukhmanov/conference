import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  IonContent,
  IonSegment,
  IonSegmentButton,
  IonLabel,
  IonList,
  IonItem,
  IonBadge,
  IonSpinner,
  IonRefresher,
  IonRefresherContent,
  IonCard,
  IonCardContent,
  IonIcon,
  IonInfiniteScroll,
  IonInfiniteScrollContent,
  RefresherCustomEvent,
  InfiniteScrollCustomEvent,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import { flagOutline, informationCircleOutline } from 'ionicons/icons';
import {
  ChatApiService,
  type ContentReportItem,
} from '../services/chat-api.service';
import { reportReasonLabel, reportStatusLabel } from './report-reasons';
import { TgPageHeaderComponent } from '../shared/tg-page-header/tg-page-header.component';
import { TgListSkeletonComponent } from '../shared/tg-list-skeleton/tg-list-skeleton.component';

const PAGE_SIZE = 30;

@Component({
  selector: 'app-my-reports',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  templateUrl: './my-reports.page.html',
  styleUrls: ['./my-reports.page.scss'],
  imports: [
    CommonModule,
    TgPageHeaderComponent,
    IonContent,
    IonSegment,
    IonSegmentButton,
    IonLabel,
    IonList,
    IonItem,
    IonBadge,
    IonRefresher,
    IonRefresherContent,
    IonCard,
    IonCardContent,
    IonIcon,
    IonInfiniteScroll,
    IonInfiniteScrollContent,
    TgListSkeletonComponent,
  ],
})
export class MyReportsPage implements OnInit {
  private api = inject(ChatApiService);
  private router = inject(Router);

  constructor() {
    addIcons({ flagOutline, informationCircleOutline });
  }

  readonly tab = signal<'active' | 'history'>('active');
  readonly activeItems = signal<ContentReportItem[]>([]);
  readonly historyItems = signal<ContentReportItem[]>([]);
  readonly activeNextCursor = signal<string | null>(null);
  readonly historyNextCursor = signal<string | null>(null);
  readonly activeHasMore = signal(false);
  readonly historyHasMore = signal(false);
  readonly activeInitialLoaded = signal(false);
  readonly historyInitialLoaded = signal(false);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly error = signal<string | null>(null);

  readonly currentItems = computed(() =>
    this.tab() === 'active' ? this.activeItems() : this.historyItems(),
  );

  readonly hasMore = computed(() =>
    this.tab() === 'active' ? this.activeHasMore() : this.historyHasMore(),
  );

  readonly currentTabLoaded = computed(() =>
    this.tab() === 'active'
      ? this.activeInitialLoaded()
      : this.historyInitialLoaded(),
  );

  readonly compactBody = computed(() => {
    if (this.error()) return true;
    const loaded = this.currentTabLoaded();
    const items = this.currentItems();
    if (!loaded && this.loading()) return true;
    if (this.loading() && items.length === 0) return true;
    if (loaded && items.length === 0) return true;
    return false;
  });

  ngOnInit(): void {
    this.loadInitialForTab('active');
  }

  navigateBack(): void {
    void this.router.navigate(['/chat/tabs/settings']);
  }

  reasonLabel(code: string): string {
    return reportReasonLabel(code);
  }

  statusLabel(s: string): string {
    return reportStatusLabel(s);
  }

  statusColor(s: string): string {
    if (s === 'pending') return 'warning';
    if (s === 'reviewed') return 'success';
    if (s === 'dismissed') return 'medium';
    return 'medium';
  }

  targetTitle(r: ContentReportItem): string {
    if (r.targetType === 'user') {
      return (
        r.reportedDisplayName?.trim() ||
        r.reportedUsername?.trim() ||
        r.groupNameSnapshot?.trim() ||
        'Жалоба (старый формат)'
      );
    }
    if (r.targetType === 'group') {
      return r.groupNameSnapshot?.trim() || 'Группа';
    }
    const name = r.reportedDisplayName?.trim() || r.reportedUsername?.trim();
    const uid = r.reportedUserId?.trim();
    return name || (uid ? `${uid.slice(0, 8)}…` : 'Сообщение');
  }

  targetSubtitle(r: ContentReportItem): string {
    if (r.targetType === 'message') return 'Сообщение в группе';
    if (r.targetType === 'group') return 'Группа целиком';
    return 'Жалоба (архив)';
  }

  formatWhen(iso: string): string {
    try {
      return new Date(iso).toLocaleString('ru-RU', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  }

  onTabChange(ev: CustomEvent): void {
    const v = (ev as { detail?: { value?: string } }).detail?.value;
    if (v !== 'active' && v !== 'history') return;
    this.tab.set(v);
    const loaded = v === 'active' ? this.activeInitialLoaded() : this.historyInitialLoaded();
    if (!loaded) {
      this.loadInitialForTab(v);
    }
  }

  private applyPage(
    t: 'active' | 'history',
    res: { items: ContentReportItem[]; nextCursor: string | null },
    append: boolean,
  ): void {
    const hasNext = res.nextCursor != null;
    if (t === 'active') {
      if (append) {
        this.activeItems.update((prev) => [...prev, ...res.items]);
      } else {
        this.activeItems.set(res.items);
      }
      this.activeNextCursor.set(res.nextCursor);
      this.activeHasMore.set(hasNext);
      this.activeInitialLoaded.set(true);
    } else {
      if (append) {
        this.historyItems.update((prev) => [...prev, ...res.items]);
      } else {
        this.historyItems.set(res.items);
      }
      this.historyNextCursor.set(res.nextCursor);
      this.historyHasMore.set(hasNext);
      this.historyInitialLoaded.set(true);
    }
  }

  loadInitialForTab(t: 'active' | 'history', done?: () => void): void {
    this.error.set(null);
    this.loading.set(true);
    this.api.listMyContentReportsPage({ tab: t, limit: PAGE_SIZE }).subscribe({
      next: (res) => {
        this.applyPage(t, res, false);
        this.loading.set(false);
        done?.();
      },
      error: () => {
        this.error.set('Не удалось загрузить список');
        if (t === 'active') this.activeInitialLoaded.set(true);
        else this.historyInitialLoaded.set(true);
        this.loading.set(false);
        done?.();
      },
    });
  }

  onRefresh(ev: RefresherCustomEvent): void {
    const t = this.tab();
    if (t === 'active') {
      this.activeItems.set([]);
      this.activeNextCursor.set(null);
      this.activeHasMore.set(false);
      this.activeInitialLoaded.set(false);
    } else {
      this.historyItems.set([]);
      this.historyNextCursor.set(null);
      this.historyHasMore.set(false);
      this.historyInitialLoaded.set(false);
    }
    this.loadInitialForTab(t, () => ev.target.complete());
  }

  onInfinite(ev: InfiniteScrollCustomEvent): void {
    const t = this.tab();
    const cursor = t === 'active' ? this.activeNextCursor() : this.historyNextCursor();
    if (!cursor || this.loadingMore()) {
      ev.target.complete();
      return;
    }
    this.loadingMore.set(true);
    this.api
      .listMyContentReportsPage({ tab: t, limit: PAGE_SIZE, cursor })
      .subscribe({
        next: (res) => {
          this.applyPage(t, res, true);
          this.loadingMore.set(false);
          ev.target.complete();
        },
        error: () => {
          this.loadingMore.set(false);
          ev.target.complete();
        },
      });
  }
}
