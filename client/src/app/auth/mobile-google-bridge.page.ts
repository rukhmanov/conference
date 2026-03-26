import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { DOCUMENT } from '@angular/common';

/**
 * Открывается в Safari / SFSafariViewController по HTTPS после Google mobile-callback.
 * In-app браузер не открывает dialogium:// — редирект делаем отсюда через JS.
 */
@Component({
  selector: 'app-mobile-google-bridge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  template:
    '<p style="margin:2rem;font-family:system-ui;text-align:center">Возврат в приложение…</p>',
})
export class MobileGoogleBridgePage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly doc = inject(DOCUMENT);

  ngOnInit(): void {
    const q = this.route.snapshot.queryParamMap;
    const token = q.get('token');
    const state = q.get('state') ?? '';
    const error = q.get('error');
    let target: string;
    if (error) {
      target = `dialogium://google-callback?error=${encodeURIComponent(error)}`;
    } else if (token) {
      const p = new URLSearchParams({ token });
      if (state) p.set('state', state);
      target = `dialogium://google-callback?${p.toString()}`;
    } else {
      target = `dialogium://google-callback?error=${encodeURIComponent('missing_token')}`;
    }
    this.doc.defaultView?.location.replace(target);
  }
}
