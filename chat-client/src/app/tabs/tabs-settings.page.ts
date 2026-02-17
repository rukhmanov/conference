import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { IonContent, IonHeader, IonTitle, IonToolbar, IonList, IonItem, IonLabel, IonIcon, IonAvatar } from '@ionic/angular/standalone';
import { CurrentUserService } from '../auth/current-user.service';
import { addIcons } from 'ionicons';
import { logOutOutline, personCircleOutline } from 'ionicons/icons';

@Component({
  selector: 'app-tabs-settings',
  standalone: true,
  templateUrl: './tabs-settings.page.html',
  styleUrls: ['./tabs-settings.page.scss'],
  imports: [
    CommonModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
    IonIcon,
    IonAvatar,
  ],
})
export class TabsSettingsPage {
  private currentUser = inject(CurrentUserService);
  currentUser$ = this.currentUser.currentUser$;
  loginMethodLabel$ = this.currentUser.loginMethodLabel$;

  constructor() {
    addIcons({ logOutOutline, personCircleOutline });
  }

  async logout() {
    await this.currentUser.signOut();
  }
}
