import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';
import { IonIcon } from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  chatbubbleOutline,
  peopleOutline,
  chatbubblesOutline,
  settingsOutline,
} from 'ionicons/icons';
@Component({
  selector: 'app-tabs',
  standalone: true,
  templateUrl: './tabs.page.html',
  styleUrls: ['./tabs.page.scss'],
  imports: [
    CommonModule,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    IonIcon,
  ],
})
export class TabsPage {
  constructor() {
    addIcons({
      chatbubbleOutline,
      peopleOutline,
      chatbubblesOutline,
      settingsOutline,
    });
  }
}
