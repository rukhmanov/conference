import { ChangeDetectionStrategy, Component, inject, signal, computed } from '@angular/core';
import {
  IonContent,
  IonButton,
  IonInput,
  IonItem,
  IonText,
  IonSpinner,
} from '@ionic/angular/standalone';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, ActivatedRoute } from '@angular/router';
import { CommonModule } from '@angular/common';
import { Subject, of } from 'rxjs';
import { debounceTime, distinctUntilChanged, switchMap, catchError } from 'rxjs/operators';
import { ChatApiService } from '../services/chat-api.service';
import { ToastController } from '@ionic/angular';
import { TgPageHeaderComponent } from '../shared/tg-page-header/tg-page-header.component';

const USERNAME_PATTERN = /^[a-z0-9_]{5,32}$/;

@Component({
  selector: 'app-complete-registration',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [
    TgPageHeaderComponent,
    IonContent,
    IonButton,
    IonInput,
    IonItem,
    IonText,
    IonSpinner,
    CommonModule,
    ReactiveFormsModule,
  ],
  templateUrl: './complete-registration.page.html',
  styleUrls: ['./complete-registration.page.scss'],
})
export class CompleteRegistrationPage {
  private fb = inject(FormBuilder);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private api = inject(ChatApiService);
  private toast = inject(ToastController);

  private checkTrigger = new Subject<string>();
  readonly isSubmitting = signal(false);
  /** 'idle' | 'checking' | 'available' | 'taken' | 'invalid' */
  availability = signal<'idle' | 'checking' | 'available' | 'taken' | 'invalid'>('idle');

  form = this.fb.group({
    username: [
      '',
      [
        Validators.required,
        Validators.minLength(5),
        Validators.maxLength(32),
        Validators.pattern(/^[a-z0-9_]+$/),
      ],
    ],
  });

  availabilityMessage = computed(() => {
    const a = this.availability();
    if (a === 'checking') return 'Проверка...';
    if (a === 'available') return 'Никнейм свободен';
    if (a === 'taken') return 'Этот никнейм уже занят';
    if (a === 'invalid') return 'Только латиница, цифры и _ (5–32 символа)';
    return '';
  });

  constructor() {
    this.form.get('username')?.valueChanges?.subscribe((v) => {
      const raw = (v ?? '').trim().toLowerCase();
      if (!raw) {
        this.availability.set('idle');
        return;
      }
      if (!USERNAME_PATTERN.test(raw)) {
        this.availability.set('invalid');
        return;
      }
      this.availability.set('checking');
      this.checkTrigger.next(raw);
    });

    this.checkTrigger
      .pipe(
        debounceTime(400),
        distinctUntilChanged(),
        switchMap((username) =>
          this.api.checkUsername(username).pipe(
            switchMap((res) => {
              this.availability.set(res.available ? 'available' : 'taken');
              return of(null);
            }),
            catchError(() => {
              this.availability.set('idle');
              return of(null);
            }),
          ),
        ),
      )
      .subscribe();
  }

  get usernameControl() {
    return this.form.get('username');
  }

  goBack(): void {
    void this.router.navigate(['/auth']);
  }

  canSubmit(): boolean {
    const raw = (this.usernameControl?.value ?? '').trim().toLowerCase();
    const validFormat = USERNAME_PATTERN.test(raw);
    const a = this.availability();
    return validFormat && a === 'available' && !this.isSubmitting();
  }

  async onSubmit(): Promise<void> {
    const raw = (this.usernameControl?.value ?? '').trim().toLowerCase();
    if (!USERNAME_PATTERN.test(raw)) {
      const t = await this.toast.create({
        message: 'Никнейм: только латиница, цифры и _ (5–32 символа)',
        color: 'warning',
        duration: 3000,
        position: 'top',
      });
      await t.present();
      return;
    }
    if (this.availability() === 'taken') {
      const t = await this.toast.create({
        message: 'Этот никнейм уже занят',
        color: 'warning',
        duration: 3000,
        position: 'top',
      });
      await t.present();
      return;
    }
    this.isSubmitting.set(true);
    this.api.completeRegistration(raw).subscribe({
      next: () => {
        const returnUrl = this.route.snapshot.queryParams['returnUrl'] || '/chat/tabs/chats';
        this.router.navigateByUrl(returnUrl);
      },
      error: async (err) => {
        this.isSubmitting.set(false);
        const msg =
          err?.error?.message || err?.message || 'Не удалось сохранить никнейм';
        const t = await this.toast.create({
          message: msg,
          color: 'danger',
          duration: 4000,
          position: 'top',
        });
        await t.present();
      },
    });
  }

  onInput(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const v = input.value || '';
    const lower = v.toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (v !== lower) {
      input.value = lower;
      this.form.get('username')?.setValue(lower, { emitEvent: true });
    }
  }
}
