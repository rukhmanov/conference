import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, Input, inject, signal } from '@angular/core';
import {
  IonFooter,
  IonToolbar,
  IonButton,
  IonContent,
  IonList,
  IonItem,
  IonRadio,
  IonRadioGroup,
  IonTextarea,
  ModalController,
  ToastController,
} from '@ionic/angular/standalone';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ChatApiService } from '../services/chat-api.service';
import { REPORT_REASON_OPTIONS } from './report-reasons';
import { TgPageHeaderComponent } from '../shared/tg-page-header/tg-page-header.component';

@Component({
  selector: 'app-report-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    TgPageHeaderComponent,
    IonFooter,
    IonToolbar,
    IonButton,
    IonContent,
    IonList,
    IonItem,
    IonRadio,
    IonRadioGroup,
    IonTextarea,
  ],
  templateUrl: './report-modal.component.html',
})
export class ReportModalComponent {
  private api = inject(ChatApiService);
  private modalCtrl = inject(ModalController);
  private toastCtrl = inject(ToastController);

  @Input() targetType: 'group' | 'message' = 'group';
  @Input() groupId = '';
  @Input() groupName = '';
  /** Для сообщения в группе. */
  @Input() messageId: string | null = null;
  @Input() conversationId: string | null = null;
  /** Подпись (отправитель сообщения). */
  @Input() reportedLabel = '';

  readonly reasonOptions = REPORT_REASON_OPTIONS;
  readonly maxDetails = 2000;
  readonly submitting = signal(false);

  readonly form = new FormGroup({
    reason: new FormControl<string>(REPORT_REASON_OPTIONS[0]!.value, {
      nonNullable: true,
      validators: [Validators.required],
    }),
    details: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(this.maxDetails)],
    }),
  });

  headerTitle(): string {
    return 'Пожаловаться';
  }

  cancel(): void {
    void this.modalCtrl.dismiss(null, 'cancel');
  }

  submit(): void {
    if (this.form.invalid || this.submitting()) return;
    const gid = this.groupId.trim();
    if (!gid) return;
    const reason = this.form.controls.reason.value;
    const details = (this.form.controls.details.value ?? '').trim();
    this.submitting.set(true);
    this.api
      .createContentReport({
        targetType: this.targetType,
        groupId: gid,
        messageId: this.targetType === 'message' ? this.messageId : undefined,
        conversationId: this.targetType === 'message' ? this.conversationId : undefined,
        reason,
        details: details.length ? details : undefined,
      })
      .subscribe({
        next: async () => {
          const t = await this.toastCtrl.create({
            message: 'Жалоба отправлена. Статус — в разделе «Мои жалобы».',
            duration: 3200,
            position: 'top',
            color: 'success',
          });
          await t.present();
          await this.modalCtrl.dismiss({ submitted: true }, 'confirm');
          this.submitting.set(false);
        },
        error: async (e) => {
          this.submitting.set(false);
          const msg =
            (e as { error?: { message?: string } })?.error?.message ?? 'Не удалось отправить жалобу';
          const t = await this.toastCtrl.create({
            message: Array.isArray(msg) ? msg.join(', ') : String(msg),
            duration: 3200,
            position: 'top',
            color: 'danger',
          });
          await t.present();
        },
      });
  }
}
