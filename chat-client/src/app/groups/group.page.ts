import { CommonModule } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import { chatbubbleOutline, videocamOutline } from 'ionicons/icons';
import { ChatApiService } from '../services/chat-api.service';

@Component({
  selector: 'app-group',
  standalone: true,
  templateUrl: './group.page.html',
  styleUrls: ['./group.page.scss'],
  imports: [
    CommonModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonBackButton,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
    IonButton,
    IonIcon,
    IonSpinner,
  ],
})
export class GroupPage {
  private api = inject(ChatApiService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  loading = signal(false);
  group = signal<any | null>(null);

  constructor() {
    addIcons({ videocamOutline, chatbubbleOutline });
    this.load();
  }

  load() {
    const id = this.route.snapshot.paramMap.get('id') ?? '';
    if (!id) return;
    this.loading.set(true);
    this.api.getGroup(id).subscribe({
      next: (g) => this.group.set(g),
      error: () => this.group.set(null),
      complete: () => this.loading.set(false),
    });
  }

  openChat() {
    const convoId = this.group()?.conversationId ?? null;
    if (convoId) this.router.navigate(['/tabs/chats', convoId]);
  }

  startVideo() {
    const convoId = this.group()?.conversationId ?? null;
    if (!convoId) return;
    this.api.createRoomLink(convoId).subscribe({
      next: (r) => {
        if (r?.joinUrl) window.location.href = r.joinUrl;
      },
    });
  }
}

