import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  Input,
  OnDestroy,
  OnInit,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { Capacitor } from '@capacitor/core';
import {
  IonButton,
  IonContent,
  IonIcon,
  IonImg,
  IonItem,
  IonLabel,
  IonList,
  IonPopover,
  ModalController,
  ToastController,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  chevronBackOutline,
  ellipsisHorizontal,
  shareOutline,
  trashOutline,
} from 'ionicons/icons';

/** Прямоугольник превью в чате (`getBoundingClientRect`) для hero-анимации модалки. */
export interface GalleryExpandOrigin {
  x: number;
  y: number;
  width: number;
  height: number;
}

@Component({
  selector: 'app-photo-gallery-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  templateUrl: './photo-gallery-modal.component.html',
  styleUrls: ['./photo-gallery-modal.component.scss'],
  imports: [
    CommonModule,
    IonContent,
    IonButton,
    IonIcon,
    IonImg,
    IonPopover,
    IonList,
    IonItem,
    IonLabel,
  ],
})
export class PhotoGalleryModalComponent implements OnInit, OnDestroy, AfterViewInit {
  @Input() photos: string[] = [];
  @Input() initialIndex = 0;
  /** Название чата (как в шапке Telegram). */
  @Input() chatTitle = '';
  /** ISO-время сообщения с фото (`message.createdAt`). */
  @Input() messageSentAt: string | undefined;
  /** Откуда «выезжает» фото при открытии (и куда сжимается при закрытии). */
  @Input() expandFrom: GalleryExpandOrigin | undefined;
  /** URL картинки под кликом — для первого кадра анимации без мигания. */
  @Input() expandHeroUrl = '';
  /** Вызывается из чата: `canDismiss` → ждём сворачивание в превью перед закрытием модалки. */
  @Input() registerExpandExit: ((runner: () => Promise<void>) => void) | undefined;
  /** Удаление: передаётся key вложения под текущим индексом (с `attachmentKeys` того же порядка, что `photos`). */
  @Input() onDeleteMessage: ((attachmentKey: string) => void | Promise<void>) | undefined;
  /** Ключи вложений в том же порядке, что и `photos` (только картинки). */
  @Input() attachmentKeys: string[] = [];

  readonly currentIndex = signal(0);
  readonly chromeVisible = signal(false);
  /** Широкий экран (≥768px): шапка и низ как на десктопе — всегда видны. */
  readonly galleryChromePinned = signal(false);

  private chromePinnedMql: MediaQueryList | null = null;
  private boundChromePinnedChange: (() => void) | null = null;

  /** Входная hero-анимация завершена — показываем основной просмотр. */
  readonly expandEnterComplete = signal(true);
  /** Класс «развернуть hero на весь экран» (вход). */
  readonly expandEnterHeroToFull = signal(false);
  /** Идёт анимация закрытия «в превью». */
  readonly expandExitActive = signal(false);
  /** Фаза сжатия hero в прямоугольник `expandFrom`. */
  readonly expandExitToThumb = signal(false);
  /** Hero входа убран с DOM после подготовки карусели (без opacity-кроссфейда — см. runExpandEnterHandoff). */
  readonly expandEnterHeroGone = signal(true);
  /** Начался handoff (убираем затемнение enter-scrim по другому условию, чем expandEnterComplete). */
  readonly expandEnterHandoffStarted = signal(false);
  readonly dragOffsetX = signal(0);
  readonly dragOffsetY = signal(0);
  readonly gestureAxis = signal<'none' | 'h' | 'v'>('none');
  readonly interactionActive = signal(false);

  private readonly modalController = inject(ModalController);
  private readonly toastCtrl = inject(ToastController);
  private readonly hostRef = inject(ElementRef<HTMLElement>);
  private readonly filmstripEl = viewChild<ElementRef<HTMLElement>>('filmstrip');

  private closing = false;

  private touchStartX = 0;
  private touchStartY = 0;
  private touchLastX = 0;
  private touchLastY = 0;
  private touchLastT = 0;
  private suppressNextClick = false;

  /** Скролл ленты кодом — не синхронизировать индекс из scroll-событий. */
  private filmstripProgrammaticScroll = false;
  private filmstripScrollDebounce: ReturnType<typeof setTimeout> | null = null;
  /** Прерывание async-handoff при уничтожении модалки. */
  private enterHandoffDead = false;

  private readonly onTouchMoveCapture = (ev: TouchEvent): void => {
    if (!this.interactionActive()) return;
    if (this.gestureAxis() !== 'none') {
      ev.preventDefault();
    }
  };

  constructor() {
    addIcons({ chevronBackOutline, shareOutline, trashOutline, ellipsisHorizontal });
  }

  ngOnInit(): void {
    const i = Math.max(0, Math.min(this.initialIndex, Math.max(0, this.photos.length - 1)));
    this.currentIndex.set(i);
    const hasExpand = !!this.expandFrom;
    this.expandEnterComplete.set(!hasExpand);
    this.expandEnterHeroGone.set(!hasExpand);
    this.expandEnterHandoffStarted.set(false);
    document.addEventListener('touchmove', this.onTouchMoveCapture, { passive: false });
    this.registerExpandExit?.(() => this.runExpandExitAnimation());
    this.initGalleryChromePinnedQuery();
  }

  /** Шапка / футер / лента: на телефоне по тапу, на десктопе закреплены. */
  chromeLayoutVisible(): boolean {
    return this.galleryChromePinned() || this.chromeVisible();
  }

  private initGalleryChromePinnedQuery(): void {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    this.chromePinnedMql = window.matchMedia('(min-width: 768px)');
    this.applyGalleryChromePinned(this.chromePinnedMql.matches);
    this.boundChromePinnedChange = () =>
      this.applyGalleryChromePinned(this.chromePinnedMql!.matches);
    this.chromePinnedMql.addEventListener('change', this.boundChromePinnedChange);
  }

  private applyGalleryChromePinned(pinned: boolean): void {
    this.galleryChromePinned.set(pinned);
    if (pinned) {
      this.chromeVisible.set(true);
      this.scheduleFilmstripCenter('auto');
    }
  }

  ngAfterViewInit(): void {
    if (this.expandEnterComplete()) return;
    const url = this.expandHeroUrl || this.currentPhoto();
    if (!url) {
      this.expandEnterComplete.set(true);
      this.expandEnterHeroGone.set(true);
      return;
    }
    void this.preloadImageDecodeAndPaint(url);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        this.expandEnterHeroToFull.set(true);
        /* Карусель раньше прятали до конца zoom — ion-img не успевал грузиться ~400ms, handoff выглядел как раньше */
        this.expandEnterComplete.set(true);
      });
    });
    const enterMs = 420;
    setTimeout(() => {
      void this.runExpandEnterHandoff(url);
    }, enterMs);
  }

  /**
   * Handoff по практике «один непрозрачный слой»: hero остаётся opaque до конца; карусель под ним после
   * expandEnterComplete; decode + несколько rAF — снятие hero одним кадром без fade (нет полупрозрачного сэндвича).
   */
  private async runExpandEnterHandoff(url: string): Promise<void> {
    this.expandEnterHandoffStarted.set(true);
    await this.preloadImageDecodeAndPaint(url);
    if (this.enterHandoffDead) return;
    this.scheduleRemoveEnterHeroAfterPaint();
  }

  private scheduleRemoveEnterHeroAfterPaint(): void {
    const remove = (): void => {
      if (this.enterHandoffDead) return;
      this.expandEnterHeroGone.set(true);
      this.expandEnterHeroToFull.set(false);
    };
    requestAnimationFrame(() => {
      if (this.enterHandoffDead) return;
      requestAnimationFrame(() => {
        if (this.enterHandoffDead) return;
        requestAnimationFrame(remove);
      });
    });
  }

  /** Декод текущего URL в кэше браузера, затем пара кадров — ion-img успевает попасть в композит. */
  private async preloadImageDecodeAndPaint(url: string): Promise<void> {
    await new Promise<void>((resolve) => {
      const img = new Image();
      const done = (): void => resolve();
      img.onload = (): void => {
        if (typeof img.decode === 'function') {
          void img.decode().then(done).catch(done);
        } else {
          done();
        }
      };
      img.onerror = done;
      img.src = url;
      if (img.complete && img.naturalWidth > 0) {
        if (typeof img.decode === 'function') {
          void img.decode().then(done).catch(done);
        } else {
          done();
        }
      }
    });
    await new Promise<void>((r) =>
      requestAnimationFrame(() => requestAnimationFrame(() => r())),
    );
  }

  /**
   Полноэкранный класс hero только после старта разъезда (иначе при раннем expandEnterComplete превью прыгало в full).
   */
  enterHeroFullLayout(): boolean {
    if (this.expandEnterHeroGone()) return false;
    if (!this.expandFrom) return true;
    return this.expandEnterHeroToFull();
  }

  /** Подпись времени: «сегодня в 16:33», «вчера в …», дата. */
  sentCaption(): string {
    return this.messageSentAt ? formatGallerySentAt(this.messageSentAt) : '';
  }

  headerMetaVisible(): boolean {
    return this.chatTitle.trim().length > 0 || this.sentCaption().length > 0;
  }

  /** Основной контент скрыт под hero (вход / выход). */
  galleryMainHidden(): boolean {
    if (this.photos.length === 0) return false;
    return !this.expandEnterComplete() || this.expandExitActive();
  }

  ngOnDestroy(): void {
    this.enterHandoffDead = true;
    document.removeEventListener('touchmove', this.onTouchMoveCapture);
    if (this.chromePinnedMql && this.boundChromePinnedChange) {
      this.chromePinnedMql.removeEventListener('change', this.boundChromePinnedChange);
    }
    if (this.filmstripScrollDebounce !== null) {
      clearTimeout(this.filmstripScrollDebounce);
    }
  }

  @HostListener('window:keydown', ['$event'])
  handleKeyDown(event: KeyboardEvent): void {
    if (event.key === 'ArrowLeft') {
      this.previousPhoto();
    } else if (event.key === 'ArrowRight') {
      this.nextPhoto();
    } else if (event.key === 'Escape') {
      void this.closeAnimated();
    }
  }

  carouselCssVars(): Record<string, number> {
    return { '--gallery-slide-count': Math.max(1, this.photos.length) };
  }

  trackTransform(): string {
    const n = Math.max(1, this.photos.length);
    const i = this.currentIndex();
    const pct = (i / n) * 100;
    const dx = this.dragOffsetX();
    return `translateX(calc(-${pct}% + ${dx}px))`;
  }

  rootTransform(): string {
    const y = this.dragOffsetY();
    const p = Math.min(Math.abs(y) / 520, 1);
    const scale = 1 - p * 0.11;
    return `translateY(${y}px) scale(${scale})`;
  }

  rootOpacity(): number {
    const y = this.dragOffsetY();
    const p = Math.min(Math.abs(y) / 400, 1);
    return Math.max(0, 1 - p * 0.62);
  }

  trackTransition(): string {
    if (this.interactionActive() && this.gestureAxis() === 'h') return 'none';
    return 'transform 0.42s cubic-bezier(0.22, 0.99, 0.35, 1)';
  }

  rootTransition(): string {
    if (this.interactionActive() && this.gestureAxis() === 'v') return 'none';
    return 'transform 0.34s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.34s ease-out';
  }

  close(): void {
    void this.closeAnimated();
  }

  async closeAnimated(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    try {
      if (this.expandFrom && !this.expandExitActive()) {
        await this.modalController.dismiss();
        return;
      }
      requestAnimationFrame(() => {
        this.dragOffsetY.set(window.innerHeight * 1.12);
      });
      await new Promise((r) => setTimeout(r, 340));
      await this.modalController.dismiss();
    } finally {
      this.closing = false;
    }
  }

  /**
   * Только анимация выхода (без dismiss): вызывается из Ionic `canDismiss`
   * при любом закрытии — кнопки, свайп, фон, жест «назад».
   */
  async runExpandExitAnimation(): Promise<void> {
    if (!this.expandFrom || this.expandExitActive()) {
      return;
    }
    this.dragOffsetY.set(0);
    this.dragOffsetX.set(0);
    this.setExpandCssVarsOnHost();
    this.expandExitActive.set(true);
    this.expandExitToThumb.set(false);
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    this.expandExitToThumb.set(true);
    await new Promise((r) => setTimeout(r, 400));
  }

  private setExpandCssVarsOnHost(): void {
    const o = this.expandFrom;
    if (!o) return;
    const h = this.hostRef.nativeElement;
    h.style.setProperty('--gallery-ex-x', `${o.x}px`);
    h.style.setProperty('--gallery-ex-y', `${o.y}px`);
    h.style.setProperty('--gallery-ex-w', `${o.width}px`);
    h.style.setProperty('--gallery-ex-h', `${o.height}px`);
  }

  currentPhoto(): string {
    return this.photos[this.currentIndex()] ?? '';
  }

  toggleChrome(): void {
    if (this.galleryChromePinned()) return;
    this.chromeVisible.update((v) => !v);
    if (this.chromeVisible()) {
      this.scheduleFilmstripCenter('auto');
    }
  }

  selectPhoto(index: number): void {
    if (index < 0 || index >= this.photos.length) return;
    this.currentIndex.set(index);
    this.scheduleFilmstripCenter('smooth');
  }

  nextPhoto(): void {
    const i = this.currentIndex();
    if (i < this.photos.length - 1) {
      this.currentIndex.set(i + 1);
      this.scheduleFilmstripCenter('smooth');
    }
  }

  previousPhoto(): void {
    const i = this.currentIndex();
    if (i > 0) {
      this.currentIndex.set(i - 1);
      this.scheduleFilmstripCenter('smooth');
    }
  }

  onFilmstripScroll(): void {
    if (this.filmstripProgrammaticScroll) return;
    if (this.filmstripScrollDebounce !== null) {
      clearTimeout(this.filmstripScrollDebounce);
    }
    this.filmstripScrollDebounce = setTimeout(() => {
      this.filmstripScrollDebounce = null;
      this.syncIndexFromFilmstripPosition();
    }, 72);
  }

  onFilmstripScrollEnd(): void {
    if (this.filmstripProgrammaticScroll) return;
    if (this.filmstripScrollDebounce !== null) {
      clearTimeout(this.filmstripScrollDebounce);
      this.filmstripScrollDebounce = null;
    }
    this.syncIndexFromFilmstripPosition();
  }

  onStageClick(): void {
    if (this.suppressNextClick) {
      this.suppressNextClick = false;
      return;
    }
    this.toggleChrome();
  }

  onPhotoTouchStart(event: TouchEvent): void {
    if (event.touches.length !== 1) return;
    const t = event.touches[0];
    this.interactionActive.set(true);
    this.gestureAxis.set('none');
    this.touchStartX = t.clientX;
    this.touchStartY = t.clientY;
    this.touchLastX = t.clientX;
    this.touchLastY = t.clientY;
    this.touchLastT = performance.now();
  }

  onPhotoTouchMove(event: TouchEvent): void {
    if (!this.interactionActive() || event.touches.length !== 1) return;
    const t = event.touches[0];
    const dx = t.clientX - this.touchStartX;
    const dy = t.clientY - this.touchStartY;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    let axis = this.gestureAxis();
    if (axis === 'none' && (absX > 12 || absY > 12)) {
      if (absX > absY * 1.15) {
        axis = 'h';
      } else if (absY > absX * 1.15) {
        axis = 'v';
      } else {
        axis = absX >= absY ? 'h' : 'v';
      }
      this.gestureAxis.set(axis);
    }

    this.touchLastX = t.clientX;
    this.touchLastY = t.clientY;
    this.touchLastT = performance.now();

    if (axis === 'h') {
      const i = this.currentIndex();
      const n = this.photos.length;
      let ox = dx;
      if (i <= 0 && ox > 0) {
        ox *= 0.3;
      }
      if (n > 0 && i >= n - 1 && ox < 0) {
        ox *= 0.3;
      }
      this.dragOffsetX.set(ox);
      this.dragOffsetY.set(0);
      return;
    }

    if (axis === 'v') {
      this.dragOffsetX.set(0);
      this.dragOffsetY.set(dy);
    }
  }

  onPhotoTouchEnd(event: TouchEvent): void {
    if (!this.interactionActive()) return;
    if (event.changedTouches.length !== 1) {
      this.resetGesture();
      return;
    }

    const t = event.changedTouches[0];
    const dx = t.clientX - this.touchStartX;
    const dy = t.clientY - this.touchStartY;
    const axis = this.gestureAxis();

    const dt = Math.max(1, performance.now() - this.touchLastT);
    const vx = (t.clientX - this.touchLastX) / dt;
    const vy = (t.clientY - this.touchLastY) / dt;

    if (axis === 'h') {
      const threshold = 56;
      const velocityThreshold = 0.38;
      const i = this.currentIndex();
      let navigated = false;
      if ((dx > threshold || vx > velocityThreshold) && i > 0) {
        this.previousPhoto();
        navigated = true;
      } else if ((dx < -threshold || vx < -velocityThreshold) && i < this.photos.length - 1) {
        this.nextPhoto();
        navigated = true;
      }
      if (navigated || Math.abs(dx) > 24 || Math.abs(vx) > velocityThreshold) {
        this.suppressNextClick = true;
      }
      this.dragOffsetX.set(0);
      this.dragOffsetY.set(0);
    } else if (axis === 'v') {
      const threshold = 96;
      const velocityThreshold = 0.48;
      const shouldClose = Math.abs(dy) > threshold || Math.abs(vy) > velocityThreshold;
      if (shouldClose) {
        this.suppressNextClick = true;
        void this.finishVerticalDismiss(dy, vy);
      } else {
        this.dragOffsetY.set(0);
      }
      this.dragOffsetX.set(0);
    } else if (Math.abs(dx) < 14 && Math.abs(dy) < 14) {
      /* тап */
    } else {
      this.suppressNextClick = true;
    }

    this.resetGesture();
  }

  private async finishVerticalDismiss(dy: number, vy: number): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    try {
      if (this.expandFrom) {
        this.dragOffsetY.set(0);
        await this.modalController.dismiss();
        return;
      }
      const direction = dy + vy * 200 > 0 ? 1 : -1;
      requestAnimationFrame(() => {
        this.dragOffsetY.set(direction * window.innerHeight * 1.25);
      });
      await new Promise((r) => setTimeout(r, 320));
      await this.modalController.dismiss();
    } finally {
      this.closing = false;
    }
  }

  private resetGesture(): void {
    this.interactionActive.set(false);
    this.gestureAxis.set('none');
  }

  stopStageBubble(event: Event): void {
    event.stopPropagation();
  }

  /** В приложении (Capacitor) — «Сохранить», в браузере — «Сохранить как…». */
  gallerySaveActionLabel(): string {
    return Capacitor.isNativePlatform() ? 'Сохранить' : 'Сохранить как…';
  }

  /** Выбор «Сохранить» из popover у кнопки «⋯». */
  savePhotoFromPopover(): void {
    void this.saveCurrentPhoto();
  }

  private async saveCurrentPhoto(): Promise<void> {
    const url = this.currentPhoto();
    if (!url) return;
    const baseName = this.fileNameForCurrentPhoto();
    try {
      const res = await fetch(url, { mode: 'cors', credentials: 'include' });
      if (!res.ok) throw new Error('fetch failed');
      const blob = await res.blob();
      const type = blob.type || 'image/jpeg';
      const file = new File([blob], baseName, { type });

      if (
        Capacitor.isNativePlatform() &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [file] })
      ) {
        try {
          await navigator.share({ files: [file], title: 'Фото' });
          return;
        } catch (e) {
          if ((e as Error)?.name === 'AbortError') return;
        }
      }

      const href = URL.createObjectURL(blob);
      try {
        const a = document.createElement('a');
        a.href = href;
        a.download = baseName;
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } finally {
        URL.revokeObjectURL(href);
      }
    } catch {
      const t = await this.toastCtrl.create({
        message: 'Не удалось сохранить фото.',
        duration: 2500,
        color: 'medium',
      });
      await t.present();
    }
  }

  private fileNameForCurrentPhoto(): string {
    const url = this.currentPhoto();
    try {
      const u = new URL(url, typeof window !== 'undefined' ? window.location.href : undefined);
      const seg = u.pathname.split('/').filter(Boolean).pop();
      if (seg && /\.(jpe?g|png|gif|webp|heic)$/i.test(seg)) {
        return (seg.split('?')[0] ?? seg).slice(0, 180);
      }
    } catch {
      /* относительный URL */
    }
    return `photo-${this.currentIndex() + 1}.jpg`;
  }

  deleteMessageTap(): void {
    const fn = this.onDeleteMessage;
    const keys = this.attachmentKeys;
    const i = this.currentIndex();
    if (!fn || keys.length === 0 || i < 0 || i >= keys.length) return;
    void Promise.resolve(fn(keys[i]!));
  }

  async shareCurrent(): Promise<void> {
    const url = this.currentPhoto();
    if (!url || !navigator.share) return;
    try {
      await navigator.share({
        title: 'Фото',
        text: 'Фото из чата',
        url,
      });
    } catch {
      /* отмена */
    }
  }

  private scheduleFilmstripCenter(behavior: ScrollBehavior): void {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => this.scrollFilmstripToIndex(this.currentIndex(), behavior));
    });
  }

  /** Центрирует превью `index` в ленте относительно видимой области. */
  private scrollFilmstripToIndex(index: number, behavior: ScrollBehavior): void {
    const strip = this.filmstripEl()?.nativeElement;
    if (!strip || this.photos.length <= 1) return;
    const thumbs = strip.querySelectorAll<HTMLElement>('.filmstrip-thumb');
    const thumb = thumbs.item(index);
    if (!thumb) return;

    const delta = this.filmstripThumbDeltaToCenter(strip, thumb);
    if (Math.abs(delta) < 0.5) return;

    this.filmstripProgrammaticScroll = true;
    strip.scrollBy({ left: delta, behavior });
    const settle = behavior === 'smooth' ? 420 : 50;
    setTimeout(() => {
      this.filmstripProgrammaticScroll = false;
    }, settle);
  }

  private filmstripThumbDeltaToCenter(strip: HTMLElement, thumb: HTMLElement): number {
    const stripRect = strip.getBoundingClientRect();
    const thumbRect = thumb.getBoundingClientRect();
    const stripCenterX = stripRect.left + stripRect.width / 2;
    const thumbCenterX = thumbRect.left + thumbRect.width / 2;
    return thumbCenterX - stripCenterX;
  }

  /** Какое превью ближе всего к центру ленты — обновляет текущее фото. */
  private syncIndexFromFilmstripPosition(): void {
    const strip = this.filmstripEl()?.nativeElement;
    if (!strip || this.photos.length <= 1) return;
    const thumbs = strip.querySelectorAll<HTMLElement>('.filmstrip-thumb');
    if (thumbs.length === 0) return;

    const stripRect = strip.getBoundingClientRect();
    const stripCenterX = stripRect.left + stripRect.width / 2;
    let best = 0;
    let bestDist = Infinity;

    thumbs.forEach((thumb, i) => {
      const r = thumb.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const d = Math.abs(cx - stripCenterX);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    });

    if (best !== this.currentIndex()) {
      this.currentIndex.set(best);
    }
  }
}

/** Строка под заголовком чата в стиле Telegram (русская локаль). */
function formatGallerySentAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) {
    return `сегодня в ${time}`;
  }
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) {
    return `вчера в ${time}`;
  }
  if (d.getFullYear() === now.getFullYear()) {
    const datePart = d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
    return `${datePart} в ${time}`;
  }
  const datePart = d.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
  });
  return `${datePart} в ${time}`;
}
