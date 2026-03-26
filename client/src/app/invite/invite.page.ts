import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { RouterLink } from '@angular/router';
import { IonButton, IonContent, IonSpinner, IonText } from '@ionic/angular/standalone';
import { ChatApiService } from '../services/chat-api.service';

@Component({
  selector: 'app-invite-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  templateUrl: './invite.page.html',
  styleUrls: ['./invite.page.scss'],
  imports: [CommonModule, IonContent, IonSpinner, IonButton, IonText, RouterLink],
})
export class InvitePage {
  private api = inject(ChatApiService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  loading = signal(true);
  error = signal<string | null>(null);

  constructor() {
    const token = this.route.snapshot.paramMap.get('token') ?? '';
    if (!token) {
      this.error.set('Ссылка недействительна');
      this.loading.set(false);
      return;
    }
    this.api.joinGroupByInvite(decodeURIComponent(token)).subscribe({
      next: (res) => {
        this.loading.set(false);
        this.router.navigate(['/chat/tabs/chats', res.conversationId]);
      },
      error: (err) => {
        const msg = err?.error?.message || 'Ссылка недействительна или истекла';
        this.error.set(msg);
        this.loading.set(false);
      },
      complete: () => this.loading.set(false),
    });
  }
}
