import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { IonAvatar, IonButton, IonButtons, IonIcon } from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import { chevronDownOutline } from 'ionicons/icons';

@Component({
  selector: 'app-tg-page-header',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonButton, IonButtons, IonIcon, IonAvatar],
  templateUrl: './tg-page-header.component.html',
  styleUrl: './tg-page-header.component.scss',
})
export class TgPageHeaderComponent {
  title = input.required<string>();
  subtitle = input<string | undefined>();
  /** Показывать ли кнопку «назад» (стиль как в чате). На корнях вкладок обычно false. */
  showBack = input(true);
  backAriaLabel = input('Назад');
  avatarUrl = input<string | undefined>();
  /** Если нет avatarUrl, показывается эта иконка (имя из ionicons). */
  leadingIcon = input<string | undefined>();
  /** Вся центральная зона как кнопка (как шапка группы в чате). */
  leadingAsButton = input(false);
  leadingAriaLabel = input('');

  backClick = output<void>();
  leadingClick = output<void>();

  constructor() {
    addIcons({ chevronDownOutline });
  }

  onBack(): void {
    this.backClick.emit();
  }

  onLeadingClick(): void {
    this.leadingClick.emit();
  }
}
