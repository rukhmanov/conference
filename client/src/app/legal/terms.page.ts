import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { IonContent } from '@ionic/angular/standalone';
import { TgPageHeaderComponent } from '../shared/tg-page-header/tg-page-header.component';

@Component({
  selector: 'app-terms',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  templateUrl: './terms.page.html',
  styleUrls: ['./terms.page.scss'],
  imports: [TgPageHeaderComponent, IonContent],
})
export class TermsPage {
  private router = inject(Router);

  goBack(): void {
    void this.router.navigate(['/auth']);
  }
}
