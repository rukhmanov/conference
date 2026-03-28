import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { IonContent } from '@ionic/angular/standalone';
import { TgPageHeaderComponent } from '../shared/tg-page-header/tg-page-header.component';

@Component({
  selector: 'app-privacy',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  templateUrl: './privacy.page.html',
  styleUrls: ['./privacy.page.scss'],
  imports: [TgPageHeaderComponent, IonContent],
})
export class PrivacyPage {
  private router = inject(Router);

  goBack(): void {
    void this.router.navigate(['/auth']);
  }
}
