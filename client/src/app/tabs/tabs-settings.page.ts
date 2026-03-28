import { ChangeDetectionStrategy, Component, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  IonContent,
  IonList,
  IonItem,
  IonLabel,
  IonIcon,
  IonAvatar,
  IonButton,
  IonToast,
  IonTextarea,
} from '@ionic/angular/standalone';
import { AlertController, ToastController } from '@ionic/angular';
import { CurrentUserService } from '../auth/current-user.service';
import { ChatApiService } from '../services/chat-api.service';
import { addIcons } from 'ionicons';
import {
  logOutOutline,
  personCircleOutline,
  shareOutline,
  trashOutline,
  flagOutline,
  starOutline,
} from 'ionicons/icons';
import { TgPageHeaderComponent } from '../shared/tg-page-header/tg-page-header.component';

@Component({
  selector: 'app-tabs-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  templateUrl: './tabs-settings.page.html',
  styleUrls: ['./tabs-settings.page.scss'],
  imports: [
    CommonModule,
    ReactiveFormsModule,
    TgPageHeaderComponent,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
    IonIcon,
    IonAvatar,
    IonButton,
    IonToast,
    IonTextarea,
    RouterLink,
  ],
})
export class TabsSettingsPage implements OnInit {
  private currentUser = inject(CurrentUserService);
  private api = inject(ChatApiService);
  private alertController = inject(AlertController);
  private toastController = inject(ToastController);

  currentUser$ = this.currentUser.currentUser$;
  loginMethodLabel$ = this.currentUser.loginMethodLabel$;
  loginEmail$ = this.currentUser.loginEmail$;

  /** Полная ссылка на чат с текущим пользователем (если есть username). */
  chatLink = signal<string | null>(null);
  copyToastOpen = signal(false);
  bioSaving = signal(false);

  readonly maxBioLen = 2000;
  readonly bioForm = new FormGroup({
    bio: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(this.maxBioLen)] }),
  });

  constructor() {
    addIcons({
      logOutOutline,
      personCircleOutline,
      shareOutline,
      trashOutline,
      flagOutline,
      starOutline,
    });
  }

  ngOnInit(): void {
    this.api.getMe().subscribe((me) => {
      const username = me?.username?.trim();
      if (username) {
        const origin = typeof window !== 'undefined' ? window.location.origin : '';
        this.chatLink.set(origin ? `${origin}/user/${encodeURIComponent(username)}` : null);
      } else {
        this.chatLink.set(null);
      }
      this.bioForm.patchValue({ bio: me?.bio ?? '' }, { emitEvent: false });
      this.bioForm.markAsPristine();
    });
  }

  saveBio(): void {
    if (this.bioForm.invalid || !this.bioForm.dirty) return;
    const text = (this.bioForm.value.bio ?? '').trim();
    this.bioSaving.set(true);
    this.api.patchMe({ bio: text.length ? text : null }).subscribe({
      next: (me) => {
        this.bioForm.patchValue({ bio: me.bio ?? '' }, { emitEvent: false });
        this.bioForm.markAsPristine();
        void this.toastController.create({
          message: 'Сохранено',
          duration: 2000,
          position: 'top',
          color: 'success',
        }).then((t) => t.present());
      },
      error: async () => {
        const toast = await this.toastController.create({
          message: 'Не удалось сохранить',
          duration: 3000,
          position: 'top',
          color: 'danger',
        });
        await toast.present();
      },
      complete: () => this.bioSaving.set(false),
    });
  }

  private async copyLink(): Promise<void> {
    const link = this.chatLink();
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      this.copyToastOpen.set(true);
    } catch {
      // fallback при share — тост не показываем
    }
  }

  async shareLink(): Promise<void> {
    const link = this.chatLink();
    if (!link) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Чат со мной',
          text: 'Напиши мне в чате',
          url: link,
        });
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          await this.copyLink();
        }
      }
    } else {
      await this.copyLink();
    }
  }

  async logout(): Promise<void> {
    await this.currentUser.signOut();
  }

  async confirmDeleteAccount(): Promise<void> {
    const alert = await this.alertController.create({
      header: 'Удалить аккаунт?',
      message: 'Будут удалены ваш профиль и все данные (чаты, сообщения, контакты). Это действие нельзя отменить.',
      buttons: [
        { text: 'Отмена', role: 'cancel' },
        {
          text: 'Удалить',
          role: 'destructive',
          handler: () => this.deleteAccount(),
        },
      ],
    });
    await alert.present();
  }

  private async deleteAccount(): Promise<void> {
    try {
      await this.api.deleteAccount().toPromise();
    } catch (err) {
      const msg = (err as { error?: { message?: string } })?.error?.message || 'Не удалось удалить аккаунт';
      const toast = await this.toastController.create({
        message: msg,
        duration: 4000,
        color: 'danger',
        position: 'top',
      });
      await toast.present();
      return;
    }
    await this.currentUser.signOut();
  }
}
