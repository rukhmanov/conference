import { ChangeDetectionStrategy, Component, HostListener, Input, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonButton,
  IonButtons,
  IonIcon,
  IonImg,
  ModalController,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import { close, chevronBack, chevronForward } from 'ionicons/icons';

@Component({
  selector: 'app-photo-gallery-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  templateUrl: './photo-gallery-modal.component.html',
  styleUrls: ['./photo-gallery-modal.component.scss'],
  imports: [
    CommonModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonContent,
    IonButton,
    IonButtons,
    IonIcon,
    IonImg,
  ],
})
export class PhotoGalleryModalComponent implements OnInit {
  @Input() photos: string[] = [];
  @Input() initialIndex = 0;

  currentIndex = 0;

  constructor(private modalController: ModalController) {
    addIcons({ close, chevronBack, chevronForward });
  }

  ngOnInit(): void {
    this.currentIndex = this.initialIndex;
  }

  @HostListener('window:keydown', ['$event'])
  handleKeyDown(event: KeyboardEvent): void {
    if (event.key === 'ArrowLeft') {
      this.previousPhoto();
    } else if (event.key === 'ArrowRight') {
      this.nextPhoto();
    } else if (event.key === 'Escape') {
      this.close();
    }
  }

  close(): void {
    this.modalController.dismiss();
  }

  nextPhoto(): void {
    if (this.currentIndex < this.photos.length - 1) {
      this.currentIndex++;
    }
  }

  previousPhoto(): void {
    if (this.currentIndex > 0) {
      this.currentIndex--;
    }
  }

  get canGoNext(): boolean {
    return this.currentIndex < this.photos.length - 1;
  }

  get canGoPrevious(): boolean {
    return this.currentIndex > 0;
  }

  get currentPhoto(): string {
    return this.photos[this.currentIndex] ?? '';
  }
}
