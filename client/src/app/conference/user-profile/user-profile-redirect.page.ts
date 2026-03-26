import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { IonContent, IonSpinner } from '@ionic/angular/standalone';
import { environment } from '../../../environments/environment';

/**
 * В приложении конференций нет страницы профиля — редирект в чат-приложение.
 */
@Component({
  selector: 'app-user-profile-redirect',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [IonContent, IonSpinner],
  template: `
    <ion-content class="ion-padding ion-text-center">
      <p class="ion-padding-top">Перенаправление в чат…</p>
      <ion-spinner name="crescent"></ion-spinner>
    </ion-content>
  `,
})
export class UserProfileRedirectPage {
  private route = inject(ActivatedRoute);

  ngOnInit(): void {
    const username = this.route.snapshot.paramMap.get('username');
    const base = (typeof window !== 'undefined' && window.location?.origin)
      ? `${window.location.origin}/chat`
      : (environment.chatAppUrl ?? '/chat');
    const url = username ? `${base.replace(/\/$/, '')}/user/${encodeURIComponent(username)}` : base;
    window.location.href = url;
  }
}
