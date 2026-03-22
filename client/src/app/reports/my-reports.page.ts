import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import {
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
  IonBackButton,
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
  RefresherCustomEvent,
} from '@ionic/angular/standalone';
import { ChatApiService, type ContentReportItem } from '../services/chat-api.service';
import { reportReasonLabel, reportStatusLabel } from './report-reasons';

@Component({
  selector: 'app-my-reports',
  standalone: true,
  templateUrl: './my-reports.page.html',
  imports: [
    CommonModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonBackButton,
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
  ],
})
export class MyReportsPage implements OnInit {
  private api = inject(ChatApiService);

  readonly tab = signal<'active' | 'history'>('active');
  readonly all = signal<ContentReportItem[] | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);

  readonly filtered = computed(() => {
    const rows = this.all();
    if (!rows) return [];
    if (this.tab() === 'active') return rows.filter((r) => r.status === 'pending');
    return rows.filter((r) => r.status !== 'pending');
  });

  ngOnInit(): void {
    this.load();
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
    if (v === 'active' || v === 'history') this.tab.set(v);
  }

  load(done?: () => void): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.listMyContentReports().subscribe({
      next: (rows) => {
        this.all.set(rows);
        this.loading.set(false);
        done?.();
      },
      error: () => {
        this.error.set('Не удалось загрузить список');
        this.loading.set(false);
        done?.();
      },
    });
  }

  onRefresh(ev: RefresherCustomEvent): void {
    this.load(() => ev.target.complete());
  }
}
