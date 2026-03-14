import { Directive, ElementRef, EventEmitter, Input, OnInit, OnDestroy, Output } from '@angular/core';

/** Порог свайпа влево (px), после которого срабатывает ответ. */
const SWIPE_THRESHOLD = 80;
/** Минимальная горизонтальная разница (px), чтобы считать жест свайпом, а не скроллом. */
const SWIPE_HORIZONTAL_MIN = 20;

/**
 * Директива «свайп влево = ответ» как в Telegram: без кнопок, по достижении порога сразу эмитит reply.
 * touchmove вешается с passive: false, чтобы предотвратить скролл при горизонтальном свайпе.
 */
@Directive({
  selector: '[appSwipeReply]',
  standalone: true,
})
export class SwipeReplyDirective implements OnInit, OnDestroy {
  @Input() appSwipeReply!: unknown;
  @Output() reply = new EventEmitter<unknown>();
  /** Эмитится при начале горизонтального свайпа (чтобы отменить долгое нажатие). */
  @Output() swipeStart = new EventEmitter<void>();

  private startX = 0;
  private startY = 0;
  private currentX = 0;
  private isSwipe = false;
  private boundTouchStart = (e: TouchEvent) => this.onTouchStart(e);
  private boundTouchMove = (e: TouchEvent) => this.onTouchMove(e);
  private boundTouchEnd = (e: TouchEvent) => this.onTouchEnd(e);

  constructor(private el: ElementRef<HTMLElement>) {}

  ngOnInit(): void {
    const host = this.el.nativeElement;
    host.addEventListener('touchstart', this.boundTouchStart, { passive: true });
  }

  ngOnDestroy(): void {
    const host = this.el.nativeElement;
    host.removeEventListener('touchstart', this.boundTouchStart, { capture: false });
    host.removeEventListener('touchmove', this.boundTouchMove, { capture: false });
    host.removeEventListener('touchend', this.boundTouchEnd, { capture: false });
    host.removeEventListener('touchcancel', this.boundTouchEnd, { capture: false });
  }

  private onTouchStart(e: TouchEvent): void {
    if (!e.touches.length) return;
    this.startX = e.touches[0].clientX;
    this.startY = e.touches[0].clientY;
    this.currentX = this.startX;
    this.isSwipe = false;
    const host = this.el.nativeElement;
    host.addEventListener('touchmove', this.boundTouchMove, { passive: false });
    host.addEventListener('touchend', this.boundTouchEnd, { capture: false });
    host.addEventListener('touchcancel', this.boundTouchEnd, { capture: false });
  }

  private onTouchMove(e: TouchEvent): void {
    if (!e.touches.length) return;
    this.currentX = e.touches[0].clientX;
    const deltaX = this.currentX - this.startX;
    const deltaY = Math.abs(e.touches[0].clientY - this.startY);
    if (!this.isSwipe && Math.abs(deltaX) > SWIPE_HORIZONTAL_MIN && Math.abs(deltaX) > deltaY) {
      this.isSwipe = true;
      this.swipeStart.emit();
    }
    if (this.isSwipe && deltaX < 0) {
      e.preventDefault();
    }
  }

  private onTouchEnd(e: TouchEvent): void {
    const host = this.el.nativeElement;
    host.removeEventListener('touchmove', this.boundTouchMove, { capture: false });
    host.removeEventListener('touchend', this.boundTouchEnd, { capture: false });
    host.removeEventListener('touchcancel', this.boundTouchEnd, { capture: false });
    const endX = e.changedTouches?.[0]?.clientX ?? this.currentX;
    const delta = this.startX - endX;
    if (this.isSwipe && delta >= SWIPE_THRESHOLD && this.appSwipeReply != null) {
      this.reply.emit(this.appSwipeReply);
    }
  }
}
