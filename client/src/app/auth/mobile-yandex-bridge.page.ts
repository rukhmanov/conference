import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { DOCUMENT } from '@angular/common';

/** HTTPS-мост для Яндекса (тот же сценарий, что и Google). */
@Component({
  selector: 'app-mobile-yandex-bridge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  template:
    '<p style="margin:2rem;font-family:system-ui;text-align:center">Возврат в приложение…</p>',
})
export class MobileYandexBridgePage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly doc = inject(DOCUMENT);

  ngOnInit(): void {
    const q = this.route.snapshot.queryParamMap;
    const code = q.get('code') ?? '';
    const state = q.get('state') ?? '';
    const error = q.get('error');
    let target: string;
    if (error) {
      target = `dialogium://auth/yandex-callback?error=${encodeURIComponent(error)}`;
    } else if (code) {
      const p = new URLSearchParams({ code, state });
      target = `dialogium://auth/yandex-callback?${p.toString()}`;
    } else {
      target = `dialogium://auth/yandex-callback?error=${encodeURIComponent('missing_code')}`;
    }
    this.doc.defaultView?.location.replace(target);
  }
}
