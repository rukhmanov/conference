import { ChangeDetectionStrategy, Component } from '@angular/core';
import {
  IonContent,
  IonButton,
  IonIcon,
  IonInput,
  IonItem,
} from '@ionic/angular/standalone';
import { HeaderUserMenuComponent } from '../../shared/header-user-menu/header-user-menu.component';
import { TgPageHeaderComponent } from '../../shared/tg-page-header/tg-page-header.component';
import { Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { addIcons } from 'ionicons';
import { videocamOutline } from 'ionicons/icons';

@Component({
  selector: 'app-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: 'home.page.html',
  styleUrls: ['home.page.scss'],
  imports: [
    TgPageHeaderComponent,
    IonContent,
    IonButton,
    IonIcon,
    IonInput,
    IonItem,
    FormsModule,
    HeaderUserMenuComponent,
  ],
})
export class HomePage {
  roomIdInput = '';

  constructor(private router: Router) {
    addIcons({ videocamOutline });
  }

  /** URL-безопасный случайный id комнаты (crypto), валиден в пути браузера. */
  private generateRoomId(): string {
    const arr = new Uint8Array(16);
    crypto.getRandomValues(arr);
    const base64 = btoa(String.fromCharCode(...arr))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    return base64;
  }

  createRoom(): void {
    const id = this.generateRoomId();
    this.router.navigate(['/conference/room', id]);
  }

  joinByRoomId(): void {
    const id = this.roomIdInput.trim();
    if (!id) return;
    this.router.navigate(['/conference/room', id]);
  }
}
