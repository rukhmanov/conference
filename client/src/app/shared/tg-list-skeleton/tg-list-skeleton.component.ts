import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { IonAvatar, IonItem, IonLabel, IonSkeletonText } from '@ionic/angular/standalone';

export type TgListSkeletonKind = 'avatar' | 'double' | 'avatar-actions' | 'one-line' | 'report';

@Component({
  selector: 'app-tg-list-skeleton',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'tg-list-skel-host',
    '[class.tg-list-skel-host--chat]': 'chatLayout()',
  },
  imports: [IonItem, IonLabel, IonAvatar, IonSkeletonText],
  templateUrl: './tg-list-skeleton.component.html',
  styleUrl: './tg-list-skeleton.component.scss',
})
export class TgListSkeletonComponent {
  kind = input<TgListSkeletonKind>('avatar');
  rowCount = input(8);
  /** Высота и отступы как у строк списка чатов. */
  chatLayout = input(false);

  rowIndices = computed(() => Array.from({ length: this.rowCount() }, (_, i) => i));
}
