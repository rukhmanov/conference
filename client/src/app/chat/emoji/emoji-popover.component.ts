import { CommonModule } from '@angular/common';
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  EventEmitter,
  OnDestroy,
  Output,
  ViewChild,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import {
  IonButton,
  IonIcon,
  IonSearchbar,
  IonSegment,
  IonSegmentButton,
  IonSpinner,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  airplaneOutline,
  bulbOutline,
  flagOutline,
  footballOutline,
  happyOutline,
  pawOutline,
  personOutline,
  pizzaOutline,
  starOutline,
  timeOutline,
} from 'ionicons/icons';
import { EmojiCatalogService, type EmojiItem } from './emoji-catalog.service';

type EmojiTab =
  | 'recent'
  | 'smileys'
  | 'people'
  | 'animals'
  | 'food'
  | 'activities'
  | 'travel'
  | 'objects'
  | 'symbols'
  | 'flags';

const RECENTS_KEY = 'tg_recent_emojis_v1';
const RECENTS_MAX = 36;

const GROUP_TO_TAB: Record<number, EmojiTab> = {
  0: 'smileys',
  1: 'people',
  2: 'animals',
  3: 'food',
  4: 'activities',
  5: 'travel',
  6: 'objects',
  7: 'symbols',
  8: 'flags',
};

@Component({
  selector: 'app-emoji-popover',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [
    CommonModule,
    IonSearchbar,
    IonSegment,
    IonSegmentButton,
    IonButton,
    IonIcon,
    IonSpinner,
  ],
  templateUrl: './emoji-popover.component.html',
  styleUrls: ['./emoji-popover.component.scss'],
})
export class EmojiPopoverComponent implements AfterViewInit, OnDestroy {
  @Output() pick = new EventEmitter<string>();

  private catalog = inject(EmojiCatalogService);
  private hostEl = inject(ElementRef<HTMLElement>);

  @ViewChild('scrollHost') private scrollHost?: ElementRef<HTMLElement>;
  private popoverViewportEl: HTMLElement | null = null;

  loading = signal(true);
  all = signal<EmojiItem[]>([]);

  query = signal('');
  tab = signal<EmojiTab>('smileys');

  recent = signal<string[]>(this.loadRecents());

  tabs: { id: EmojiTab; label: string; icon: string }[] = [
    { id: 'recent', label: 'Недавние', icon: 'time-outline' },
    { id: 'smileys', label: 'Смайлы', icon: 'happy-outline' },
    { id: 'people', label: 'Люди', icon: 'person-outline' },
    { id: 'animals', label: 'Животные', icon: 'paw-outline' },
    { id: 'food', label: 'Еда', icon: 'pizza-outline' },
    { id: 'activities', label: 'Активности', icon: 'football-outline' },
    { id: 'travel', label: 'Путешествия', icon: 'airplane-outline' },
    { id: 'objects', label: 'Объекты', icon: 'bulb-outline' },
    { id: 'symbols', label: 'Символы', icon: 'star-outline' },
    { id: 'flags', label: 'Флаги', icon: 'flag-outline' },
  ];

  private observing = false;
  private sectionObserver: IntersectionObserver | null = null;
  private programmaticScrollTimer: number | null = null;
  private scrollRaf: number | null = null;
  private lastKnownTabFromScroll: EmojiTab | null = null;
  private boundOnScroll = () => this.onHostScroll();

  /** Поиск: когда есть query — показываем результаты одним списком без секций/scroll-sync. */
  searchResults = computed(() => {
    const q = this.query().trim().toLowerCase();
    if (!q) return [];
    const items = this.all();
    return items.filter((e) => {
      if (e.emoji.includes(q)) return true;
      if (e.label.toLowerCase().includes(q)) return true;
      return e.tags.some((t) => t.toLowerCase().includes(q));
    });
  });

  sections = computed(() => {
    const list = this.all();
    const byTab = new Map<EmojiTab, EmojiItem[]>();
    for (const t of this.tabs) {
      if (t.id !== 'recent') byTab.set(t.id, []);
    }
    for (const e of list) {
      const tab = GROUP_TO_TAB[e.group];
      if (!tab) continue;
      byTab.get(tab)?.push(e);
    }
    return byTab;
  });

  constructor() {
    addIcons({
      timeOutline,
      happyOutline,
      starOutline,
      personOutline,
      pawOutline,
      pizzaOutline,
      footballOutline,
      airplaneOutline,
      bulbOutline,
      flagOutline,
    });

    void this.init();

    effect(() => {
      // поддерживаем recents актуальными в пределах сессии
      this.saveRecents(this.recent());
    });
  }

  ngAfterViewInit(): void {
    // Инициализируем scroll-sync после первого рендера.
    queueMicrotask(() => {
      this.popoverViewportEl = this.findPopoverViewport();
      this.setupSectionObserver();
      this.bindScrollListener();
    });
  }

  ngOnDestroy(): void {
    this.sectionObserver?.disconnect();
    this.sectionObserver = null;
    this.unbindScrollListener();
    if (this.programmaticScrollTimer != null) {
      window.clearTimeout(this.programmaticScrollTimer);
      this.programmaticScrollTimer = null;
    }
    if (this.scrollRaf != null) {
      cancelAnimationFrame(this.scrollRaf);
      this.scrollRaf = null;
    }
  }

  private async init(): Promise<void> {
    this.loading.set(true);
    try {
      const list = await this.catalog.load();
      this.all.set(list);
    } finally {
      this.loading.set(false);
      queueMicrotask(() => {
        this.popoverViewportEl = this.findPopoverViewport();
        this.setupSectionObserver();
        this.bindScrollListener();
      });
    }
  }

  onSearch(value: string): void {
    this.query.set(value ?? '');
    queueMicrotask(() => this.onHostScroll());
  }

  setTab(id: string | null | undefined): void {
    const next = (id ?? 'smileys') as EmojiTab;
    this.tab.set(next);
    // Поиск активен — не скроллим к секции
    if (this.query().trim()) return;
    this.scrollToSection(next);
  }

  onPick(emoji: string): void {
    if (!emoji) return;
    this.pushRecent(emoji);
    this.pick.emit(emoji);
  }

  private scrollToSection(tab: EmojiTab): void {
    const host = this.popoverViewportEl ?? this.scrollHost?.nativeElement;
    if (!host) return;

    const selector = tab === 'recent' ? '[data-emoji-section="recent"]' : `[data-emoji-section="${tab}"]`;
    const el = host.querySelector<HTMLElement>(selector);
    if (!el) return;

    const header = host.querySelector<HTMLElement>('.tg-emoji-header');
    const headerH = header?.getBoundingClientRect().height ?? 0;
    const hostTop = host.getBoundingClientRect().top;
    const elTop = el.getBoundingClientRect().top;

    const targetTop = host.scrollTop + (elTop - hostTop) - headerH - 8;

    // Пока идёт программный скролл — не меняем активный таб от observer.
    this.observing = false;
    host.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    if (this.programmaticScrollTimer != null) window.clearTimeout(this.programmaticScrollTimer);
    this.programmaticScrollTimer = window.setTimeout(() => {
      this.observing = true;
    }, 350);
  }

  private setupSectionObserver(): void {
    if (this.sectionObserver) return;
    const host = this.popoverViewportEl ?? this.scrollHost?.nativeElement;
    if (!host) return;
    if (this.loading()) return;

    this.observing = true;
    this.sectionObserver = new IntersectionObserver(
      (entries) => {
        if (!this.observing) return;
        if (this.query().trim()) return;

        const header = host.querySelector<HTMLElement>('.tg-emoji-header');
        const headerH = header?.getBoundingClientRect().height ?? 0;

        // Берём секцию, которая ближе всего к "верхней линии" под шапкой.
        const visible = entries.filter((e) => e.isIntersecting);
        const top = visible
          .map((e) => ({ el: e.target as HTMLElement, top: e.boundingClientRect.top ?? 0 }))
          .sort((a, b) => Math.abs(a.top - headerH) - Math.abs(b.top - headerH))[0]?.el;
        const tab = top?.dataset?.['emojiSection'] as EmojiTab | undefined;
        if (tab && this.tab() !== tab) this.tab.set(tab);
      },
      {
        root: host,
        threshold: [0.01, 0.25, 0.5],
        rootMargin: '-20px 0px -70% 0px',
      },
    );

    const sections = host.querySelectorAll<HTMLElement>('[data-emoji-section]');
    sections.forEach((s) => this.sectionObserver?.observe(s));
  }

  private bindScrollListener(): void {
    const host = this.popoverViewportEl ?? this.scrollHost?.nativeElement;
    if (!host) return;
    host.removeEventListener('scroll', this.boundOnScroll);
    host.addEventListener('scroll', this.boundOnScroll, { passive: true });
    this.onHostScroll();
  }

  private unbindScrollListener(): void {
    const host = this.popoverViewportEl ?? this.scrollHost?.nativeElement;
    host?.removeEventListener('scroll', this.boundOnScroll);
  }

  private onHostScroll(): void {
    if (this.scrollRaf != null) return;
    this.scrollRaf = requestAnimationFrame(() => {
      this.scrollRaf = null;
      if (!this.observing) return;
      if (this.query().trim()) return;
      const host = this.popoverViewportEl ?? this.scrollHost?.nativeElement;
      if (!host) return;

      const header = host.querySelector<HTMLElement>('.tg-emoji-header');
      const headerH = header?.getBoundingClientRect().height ?? 0;
      const hostTop = host.getBoundingClientRect().top;
      const focusY = hostTop + headerH + 10;

      const nodes = Array.from(host.querySelectorAll<HTMLElement>('[data-emoji-section]'));
      const sections = nodes.filter((el) => el.dataset['emojiSection'] && el.dataset['emojiSection'] !== 'search');
      if (!sections.length) return;

      let best: { tab: EmojiTab; score: number } | null = null;
      for (const s of sections) {
        const tab = s.dataset['emojiSection'] as EmojiTab | undefined;
        if (!tab) continue;
        const top = s.getBoundingClientRect().top;
        const passed = top <= focusY;
        const score = passed ? focusY - top : 100000 + (top - focusY);
        if (!best || score < best.score) best = { tab, score };
      }

      const nextTab = best?.tab ?? null;
      if (nextTab && this.lastKnownTabFromScroll !== nextTab) {
        this.lastKnownTabFromScroll = nextTab;
        if (this.tab() !== nextTab) this.tab.set(nextTab);
      }
    });
  }

  private findPopoverViewport(): HTMLElement | null {
    const start = this.hostEl.nativeElement;
    const popover = start.closest('ion-popover');
    const viewport = (popover ? popover.querySelector('.popover-viewport') : null) as HTMLElement | null;
    return viewport;
  }

  private pushRecent(emoji: string): void {
    this.recent.update((prev) => {
      const next = [emoji, ...prev.filter((e) => e !== emoji)].slice(0, RECENTS_MAX);
      return next;
    });
  }

  private loadRecents(): string[] {
    try {
      const raw = localStorage.getItem(RECENTS_KEY);
      const arr = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }

  private saveRecents(list: string[]): void {
    try {
      localStorage.setItem(RECENTS_KEY, JSON.stringify(list.slice(0, RECENTS_MAX)));
    } catch {
      // ignore
    }
  }
}

