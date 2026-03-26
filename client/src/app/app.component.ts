import { ChangeDetectionStrategy, Component, inject, OnInit } from '@angular/core';
import { IonApp, IonRouterOutlet } from '@ionic/angular/standalone';
import { ChatApiService } from './services/chat-api.service';
import { CurrentUserService } from './auth/current-user.service';
import { ChatSocketService } from './services/chat-socket.service';
import { PushRegistrationService } from './services/push-registration.service';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: 'app.component.html',
  imports: [IonApp, IonRouterOutlet],
})
export class AppComponent implements OnInit {
  private chatApi = inject(ChatApiService);
  private currentUser = inject(CurrentUserService);
  private chatSocket = inject(ChatSocketService);
  private push = inject(PushRegistrationService);
  private didSync = false;

  ngOnInit(): void {
    const token = localStorage.getItem('auth_token');
    if (token) {
      this.chatSocket.connect(token);
      void this.push.tryRegister();
    }
  }

  constructor() {
    this.currentUser.currentUser$.subscribe((u) => {
      if (u) {
        const token = localStorage.getItem('auth_token');
        if (token) {
          this.chatSocket.connect(token);
          void this.push.tryRegister();
        }
      }
      if (!u || this.didSync) return;
      this.didSync = true;
      this.chatApi.syncMe().subscribe({ error: () => {} });
    });
  }
}
