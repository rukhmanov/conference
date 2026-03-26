import { ChangeDetectionStrategy, Component, OnDestroy, computed, signal, inject, NgZone } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { CommonModule } from '@angular/common';
import { Router, ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import {
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonButtons,
  IonInput,
  IonButton,
  IonLabel,
  IonNote,
  IonItem,
  IonList,
  IonToggle,
  IonIcon,
  ToastController,
  ActionSheetController,
} from '@ionic/angular/standalone';
import { HeaderUserMenuComponent } from '../../shared/header-user-menu/header-user-menu.component';
import { Room, RoomEvent, Track } from 'livekit-client';
import type { RemoteParticipant } from 'livekit-client';
import { LocalAudioTrack, LocalVideoTrack } from 'livekit-client';
import { LivekitService } from '../../services/livekit.service';
import { ChatApiService } from '../../services/chat-api.service';
import { CurrentUserService } from '../../auth/current-user.service';
import { coalesceLiveKitWebSocketUrl } from '../../shared/livekit-connect-url';
import { addIcons } from 'ionicons';
import type { ScreenShareCaptureOptions } from 'livekit-client';
import {
  micOutline,
  micOffOutline,
  videocamOutline,
  videocamOffOutline,
  shareOutline,
  exitOutline,
  personOutline,
  desktopOutline,
  copyOutline,
  expandOutline,
  contractOutline,
  stopCircleOutline,
  arrowBackOutline,
  chatbubbleOutline,
} from 'ionicons/icons';

export interface ParticipantView {
  identity: string;
  name: string;
  isLocal: boolean;
  /** Основное видео: экран (если шарит) или камера */
  videoTrack: MediaStreamTrack | null;
  /** Только камера — для миниатюр в полосе при демонстрации экрана */
  cameraTrack: MediaStreamTrack | null;
  /** Только screen share — для главного большого вида */
  screenTrack: MediaStreamTrack | null;
  audioTrack: MediaStreamTrack | null;
  isSpeaking: boolean;
  isMicMuted: boolean;
  isCameraOff: boolean;
  /** Участник сейчас демонстрирует экран */
  isScreenSharing: boolean;
}

@Component({
  selector: 'app-room',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: 'room.page.html',
  styleUrls: ['room.page.scss'],
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonContent,
  IonInput,
  IonButton,
  IonLabel,
  IonNote,
  IonItem,
  IonList,
  IonToggle,
  IonIcon,
    HeaderUserMenuComponent,
  ],
})
export class RoomPage implements OnDestroy {
  private livekit = inject(LivekitService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private chatApi = inject(ChatApiService);
  private toastCtrl = inject(ToastController);
  private actionSheetCtrl = inject(ActionSheetController);
  private currentUserService = inject(CurrentUserService);
  private ngZone = inject(NgZone);

  room = signal<Room | null>(null);
  roomName = '';
  /** Беседа чата, с которой связана эта видеокомната (query `chat` или ответ API). */
  linkedConversationId = signal<string | null>(null);
  participantName = '';
  joined = signal(false);
  connecting = signal(false);
  error = signal<string | null>(null);
  /** Ошибка из‑за отказа в доступе к камере/микрофону — показываем кнопку «Запросить снова» */
  permissionDenied = signal(false);

  /** Включить микрофон при входе (сохраняется для авторизованных). */
  startWithMicOn = signal(true);
  /** Включить камеру при входе (сохраняется для авторизованных). */
  startWithCameraOn = signal(true);

  private static readonly STORAGE_KEY_MIC = 'room_start_mic';
  private static readonly STORAGE_KEY_CAMERA = 'room_start_camera';

  localVideoTrack = signal<MediaStreamTrack | null>(null);
  localAudioTrack = signal<MediaStreamTrack | null>(null);
  micEnabled = signal(true);
  cameraEnabled = signal(true);
  screenShareEnabled = signal(false);
  /** Блок демонстрации экрана развёрнут на весь экран */
  isFullscreen = signal(false);

  remoteParticipants = signal<Map<string, ParticipantView>>(new Map());
  activeSpeakerIdentities = signal<Set<string>>(new Set());

  localStream = computed(() => {
    const v = this.localVideoTrack();
    return v ? new MediaStream([v]) : null;
  });

  participantsList = computed(() => {
    const local = this.room()?.localParticipant;
    const list: ParticipantView[] = [];
    const activeSpeakers = this.activeSpeakerIdentities();

    if (local && this.joined()) {
      const screenPub = local.getTrackPublication(Track.Source.ScreenShare);
      const videoPub = local.getTrackPublication(Track.Source.Camera);
      const audioPub = local.getTrackPublication(Track.Source.Microphone);
      const screenTrack = screenPub?.track?.mediaStreamTrack ?? null;
      const cameraTrack = videoPub?.track?.mediaStreamTrack ?? null;
      const mainVideoPub = screenPub?.track ? screenPub : videoPub;
      list.push({
        identity: local.identity,
        name: local.name ?? local.identity,
        isLocal: true,
        videoTrack: mainVideoPub?.track?.mediaStreamTrack ?? null,
        cameraTrack,
        screenTrack,
        audioTrack: audioPub?.track?.mediaStreamTrack ?? null,
        isSpeaking: activeSpeakers.has(local.identity),
        isMicMuted: !this.micEnabled(),
        isCameraOff: !mainVideoPub?.track || (mainVideoPub?.isMuted ?? true),
        isScreenSharing: this.screenShareEnabled(),
      });
    }

    this.remoteParticipants().forEach((p) =>
      list.push({
        ...p,
        isSpeaking: activeSpeakers.has(p.identity),
      })
    );
    return list;
  });

  /** Кто-то в комнате демонстрирует экран (локально или удалённо) */
  someoneIsScreenSharing = computed(() =>
    this.participantsList().some((p) => p.isScreenSharing)
  );

  /** Участник, который сейчас демонстрирует экран (для большого вида) */
  screenShareParticipant = computed(
    () => this.participantsList().find((p) => p.isScreenSharing) ?? null
  );

  /** Кнопка «Поделиться экраном» доступна только если никто не шарит или шарим мы (чтобы выключить) */
  canShareScreen = computed(
    () => !this.someoneIsScreenSharing() || this.screenShareEnabled()
  );

  /** Чат в комнате (LiveKit Data API — text streams). */
  roomChatMessages = signal<Array<{ identity: string; name: string; text: string; timestamp: number }>>([]);
  roomChatDraft = signal('');
  roomChatOpen = signal(false);

  activeSpeakerIdentity = computed(() => {
    const set = this.activeSpeakerIdentities();
    return set.size > 0 ? Array.from(set)[0] : null;
  });

  /** Колонки и строки сетки для равных квадратов */
  gridCols = computed(() => {
    const n = this.participantsList().length || 1;
    return Math.ceil(Math.sqrt(n));
  });
  gridRows = computed(() => {
    const n = this.participantsList().length || 1;
    const cols = this.gridCols();
    return Math.ceil(n / cols);
  });

  /** Кэш видеопотоков по identity+trackId, чтобы не перепривязывать srcObject и не вызывать мерцание */
  private videoStreamCache = new Map<string, MediaStream>();

  streamFor(p: ParticipantView): MediaStream {
    if (!p.videoTrack) return new MediaStream();
    const key = `${p.identity}:${p.videoTrack.id}`;
    let stream = this.videoStreamCache.get(key);
    if (stream) return stream;
    stream = new MediaStream([p.videoTrack]);
    this.videoStreamCache.set(key, stream);
    return stream;
  }

  /** Поток камеры участника (для миниатюр в полосе при демонстрации экрана) */
  streamForCamera(p: ParticipantView): MediaStream {
    const track = p.cameraTrack ?? null;
    if (!track) return new MediaStream();
    const key = `${p.identity}:camera:${track.id}`;
    let stream = this.videoStreamCache.get(key);
    if (stream) return stream;
    stream = new MediaStream([track]);
    this.videoStreamCache.set(key, stream);
    return stream;
  }

  private pruneVideoStreamCache(currentIdentities: Set<string>): void {
    for (const key of this.videoStreamCache.keys()) {
      if (!currentIdentities.has(key.split(':')[0])) this.videoStreamCache.delete(key);
    }
  }

  constructor() {
    addIcons({
      micOutline,
      micOffOutline,
      videocamOutline,
      videocamOffOutline,
      shareOutline,
      exitOutline,
      personOutline,
      desktopOutline,
      copyOutline,
      expandOutline,
      contractOutline,
      stopCircleOutline,
      arrowBackOutline,
      chatbubbleOutline,
    });
  }

  private fullscreenChangeHandler = (): void => {
    const el = typeof document !== 'undefined' ? document.getElementById('main-screen-share') : null;
    this.isFullscreen.set(!!el && document.fullscreenElement === el);
  };

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('roomId');
    if (id) this.roomName = id;
    const chatFromUrl = this.route.snapshot.queryParamMap.get('chat')?.trim();
    if (chatFromUrl) this.linkedConversationId.set(chatFromUrl);
    const displayName = this.currentUserService.getDisplayName();
    this.participantName = displayName || 'Аноним';
    if (this.isAuthenticated()) {
      this.loadMediaPrefs();
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('fullscreenchange', this.fullscreenChangeHandler);
    }
  }

  private isAuthenticated(): boolean {
    return !!this.currentUserService.getDisplayName()?.trim();
  }

  /** Понятное сообщение при ошибке подключения к конференции (часто на телефоне при ws вместо wss). */
  private normalizeConnectionError(msg: string): string {
    const s = msg.toLowerCase();
    const onLocalDev =
      typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1');
    if (s.includes('invalid api key')) {
      return (
        'LiveKit отклонил токен: API-ключ в JWT не совпадает с ключами сервера LiveKit. ' +
          'В `backend/.env` выставьте `LIVEKIT_API_KEY` и `LIVEKIT_API_SECRET` так же, как на сервере LiveKit ' +
          '(для Docker из репозитория по умолчанию это `devkey` и `secret`, см. README-RUN.md). ' +
          'Или задайте `LIVEKIT_KEYS` при запуске контейнера под ваши значения из `.env`.'
      );
    }
    const looksLikeUnreachable =
      s.includes('signal connection') ||
      s.includes('load failed') ||
      s.includes('failed to fetch') ||
      s.includes('serverunreachable') ||
      s.includes('connection refused');

    if (looksLikeUnreachable) {
      if (onLocalDev) {
        return (
          'Сервер LiveKit не запущен или недоступен на localhost:7880. ' +
          'В отдельном терминале выполните: livekit-server --dev ' +
          '(ключи по умолчанию devkey / secret должны совпадать с LIVEKIT_API_KEY и LIVEKIT_API_SECRET в .env бэкенда). ' +
          'Подробнее — README-RUN.md в корне репозитория.'
        );
      }
      return (
        'Не удалось подключиться к серверу конференции. ' +
        'Если открыли с телефона — попробуйте открыть ссылку в обычном браузере (Safari или Chrome), а не во встроенном (например, в Telegram). ' +
        'Проверьте интернет и попробуйте снова.'
      );
    }
    return msg;
  }

  private loadMediaPrefs(): void {
    if (typeof localStorage === 'undefined') return;
    const mic = localStorage.getItem(RoomPage.STORAGE_KEY_MIC);
    const camera = localStorage.getItem(RoomPage.STORAGE_KEY_CAMERA);
    if (mic === 'false') this.startWithMicOn.set(false);
    if (camera === 'false') this.startWithCameraOn.set(false);
  }

  /** Сохранить выбор микрофона/камеры (только для авторизованных). */
  saveMediaPrefs(): void {
    if (typeof localStorage === 'undefined' || !this.isAuthenticated()) return;
    localStorage.setItem(RoomPage.STORAGE_KEY_MIC, String(this.startWithMicOn()));
    localStorage.setItem(RoomPage.STORAGE_KEY_CAMERA, String(this.startWithCameraOn()));
  }

  get shareUrl(): string {
    const base = typeof window !== 'undefined' ? window.location.origin : '';
    const id = this.roomName.trim() || this.route.snapshot.paramMap.get('roomId') || '';
    return id ? `${base}/room/${id}` : `${base}/room`;
  }

  /** URL аватара текущего пользователя (для заглушки при выключенной камере). */
  currentUserAvatarUrl(): string | null {
    return this.currentUserService.getAvatarUrl();
  }

  private hasStoredJwt(): boolean {
    if (typeof localStorage === 'undefined') return false;
    return !!localStorage.getItem('auth_token')?.trim();
  }

  private joinErrorMessage(e: unknown): string {
    if (e instanceof HttpErrorResponse) {
      const body = e.error;
      if (body && typeof body === 'object' && 'message' in body) {
        const m = (body as { message: unknown }).message;
        if (typeof m === 'string' && m.trim()) return m;
        if (Array.isArray(m) && m[0] != null) return String(m[0]);
      }
      if (e.status === 401) {
        return (
          e.message ||
          'Нужна авторизация: войдите в аккаунт, чтобы присоединиться к звонку из чата.'
        );
      }
      if (e.status === 403) {
        return e.message || 'Нет доступа к этой комнате.';
      }
      return e.message || String(e);
    }
    return e instanceof Error ? e.message : String(e);
  }

  /** Уникальный identity для анонимного участника (без авторизации). */
  private getOrCreateAnonymousIdentity(): string {
    if (typeof sessionStorage === 'undefined') return `anon_${Math.random().toString(36).slice(2, 11)}`;
    let id = sessionStorage.getItem('anon_identity');
    if (!id) {
      id = 'anon_' + (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2, 15));
      sessionStorage.setItem('anon_identity', id);
    }
    return id;
  }

  async join() {
    const room = this.roomName.trim();
    const name = this.participantName.trim() || 'Аноним';
    if (!room) {
      this.error.set('Введите название комнаты');
      return;
    }
    if (
      typeof navigator !== 'undefined' &&
      !navigator.mediaDevices?.getUserMedia
    ) {
      this.error.set(
        'Камера и микрофон доступны только по HTTPS. Откройте https://' +
          (location?.hostname || 'сервер')
      );
      return;
    }
    this.error.set(null);
    this.permissionDenied.set(false);
    this.connecting.set(true);
    const identity = this.currentUserService.getDisplayName() ? name : this.getOrCreateAnonymousIdentity();
    try {
      // Запрашиваем доступ к камере и микрофону сразу по клику — так браузер показывает диалог разрешений
      // и при нажатии «Запросить снова» запрос может повториться (если разрешение не было явно «Заблокировать»).
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      const videoTrack = stream.getVideoTracks()[0] ?? null;
      const audioTrack = stream.getAudioTracks()[0] ?? null;

      const res = await firstValueFrom(
        this.livekit.getToken(room, identity, name, {
          // Без токена в storage — гость; иначе всегда шлём JWT (даже до гидрации OAuth в памяти).
          skipAuth: !this.hasStoredJwt(),
        }),
      );
      const r = new Room();
      this.room.set(r);

      const updateRemote = () => this.updateRemoteParticipants(r);
      const updateSpeakers = (participants: import('livekit-client').Participant[]) => {
        this.activeSpeakerIdentities.set(
          new Set(participants.map((p) => p.identity))
        );
      };

      r.on(RoomEvent.TrackSubscribed, (track) => {
        if (track.sid) {
          updateRemote();
          if (track.kind === Track.Kind.Audio) {
            this.attachRemoteAudio(track.mediaStreamTrack!);
          }
        }
      });
      r.on(RoomEvent.TrackUnsubscribed, () => updateRemote());
      r.on(RoomEvent.TrackUnpublished, () => updateRemote());
      r.on(RoomEvent.LocalTrackUnpublished, () => updateRemote());
      r.on(RoomEvent.TrackMuted, () => updateRemote());
      r.on(RoomEvent.TrackUnmuted, () => updateRemote());
      r.on(RoomEvent.ParticipantConnected, () => updateRemote());
      r.on(RoomEvent.ParticipantDisconnected, () => updateRemote());
      r.on(RoomEvent.ActiveSpeakersChanged, updateSpeakers);

      await r.connect(coalesceLiveKitWebSocketUrl(res.serverUrl), res.token);

      // Публикуем уже полученные треки вместо enableCameraAndMicrophone() — не вызываем getUserMedia повторно.
      if (videoTrack) {
        const localVideo = new LocalVideoTrack(videoTrack, undefined, true);
        await r.localParticipant.publishTrack(localVideo, { source: Track.Source.Camera });
      }
      if (audioTrack) {
        const localAudio = new LocalAudioTrack(audioTrack, undefined, true);
        await r.localParticipant.publishTrack(localAudio, { source: Track.Source.Microphone });
      }

      const camPub = r.localParticipant.getTrackPublication(Track.Source.Camera);
      const micPub = r.localParticipant.getTrackPublication(
        Track.Source.Microphone
      );
      if (camPub?.track?.mediaStreamTrack)
        this.localVideoTrack.set(camPub.track.mediaStreamTrack);
      if (micPub?.track?.mediaStreamTrack)
        this.localAudioTrack.set(micPub.track.mediaStreamTrack);

      const wantMic = this.startWithMicOn();
      const wantCamera = this.startWithCameraOn();
      this.micEnabled.set(wantMic);
      this.cameraEnabled.set(wantCamera);
      await r.localParticipant.setMicrophoneEnabled(wantMic);
      await r.localParticipant.setCameraEnabled(wantCamera);
      if (!wantCamera) this.localVideoTrack.set(null);
      updateRemote();

      const meta = JSON.stringify({
        displayName: name,
        avatarUrl: this.currentUserAvatarUrl() ?? undefined,
      });
      await r.localParticipant.setMetadata(meta);

      this.roomChatMessages.set([]);
      const topic = 'room-chat';
      r.registerTextStreamHandler(topic, (reader, participantInfo) => {
        (async () => {
          try {
            const text = await reader.readAll();
            const participant =
              r.remoteParticipants.get(participantInfo.identity) ??
              (r.localParticipant.identity === participantInfo.identity ? r.localParticipant : null);
            const displayName = participant?.name ?? participantInfo.identity;
            this.ngZone.run(() => {
              this.roomChatMessages.update((list) =>
                list.concat([
                  {
                    identity: participantInfo.identity,
                    name: displayName,
                    text: text.trim(),
                    timestamp: Date.now(),
                  },
                ])
              );
            });
          } catch (err) {
            console.error('Room chat stream read error', err);
          }
        })();
      });

      this.joined.set(true);
    } catch (e) {
      const r = this.room();
      if (r) {
        r.disconnect();
        this.room.set(null);
      }
      const isPermissionDenied =
        (e instanceof DOMException && e.name === 'NotAllowedError') ||
        (e instanceof Error && (e.name === 'NotAllowedError' || /permission denied|Permission denied/i.test(e.message)));
      this.permissionDenied.set(!!isPermissionDenied);
      if (isPermissionDenied) {
        this.error.set(
          'Доступ к камере и микрофону заблокирован. Браузер не покажет запрос снова. ' +
            'Разрешите доступ: нажмите на значок замка или камеры слева от адреса этой страницы → «Настройки сайта» или «Управление доступом» → для «Камера» и «Микрофон» выберите «Разрешить». Затем нажмите «Повторить» ниже.'
        );
      } else {
        const msg = this.joinErrorMessage(e);
        this.error.set(this.normalizeConnectionError(msg));
        console.error('Room join error:', e);
      }
    } finally {
      this.connecting.set(false);
    }
  }

  private updateRemoteParticipants(r: Room): void {
    const map = new Map<string, ParticipantView>();
    const speakers = this.activeSpeakerIdentities();
    const identities = new Set<string>([r.localParticipant.identity]);
    r.remoteParticipants.forEach((p: RemoteParticipant) => {
      identities.add(p.identity);
      const screenPub = p.getTrackPublication(Track.Source.ScreenShare);
      const videoPub = p.getTrackPublication(Track.Source.Camera);
      const audioPub = p.getTrackPublication(Track.Source.Microphone);
      const screenTrack = screenPub?.track?.mediaStreamTrack ?? null;
      const cameraTrack = videoPub?.track?.mediaStreamTrack ?? null;
      const mainVideoPub = screenPub?.track ? screenPub : videoPub;
      map.set(p.identity, {
        identity: p.identity,
        name: p.name ?? p.identity,
        isLocal: false,
        videoTrack: mainVideoPub?.track?.mediaStreamTrack ?? null,
        cameraTrack,
        screenTrack,
        audioTrack: audioPub?.track?.mediaStreamTrack ?? null,
        isSpeaking: speakers.has(p.identity),
        isMicMuted: audioPub?.isMuted ?? true,
        isCameraOff: !mainVideoPub?.track || (mainVideoPub?.isMuted ?? true),
        isScreenSharing: !!screenPub?.track,
      });
    });
    this.pruneVideoStreamCache(identities);
    this.remoteParticipants.set(map);
  }

  private attachRemoteAudio(track: MediaStreamTrack): void {
    if (typeof document === 'undefined') return;
    const el = document.createElement('audio');
    el.autoplay = true;
    el.srcObject = new MediaStream([track]);
    el.style.display = 'none';
    document.body.appendChild(el);
    (this as { _remoteAudioElements?: HTMLAudioElement[] })._remoteAudioElements =
      (this as { _remoteAudioElements?: HTMLAudioElement[] })._remoteAudioElements || [];
    (this as { _remoteAudioElements?: HTMLAudioElement[] })._remoteAudioElements!.push(el);
  }

  async toggleMic() {
    const r = this.room();
    if (!r) return;
    const next = !this.micEnabled();
    await r.localParticipant.setMicrophoneEnabled(next);
    this.micEnabled.set(next);
  }

  async toggleCamera() {
    const r = this.room();
    if (!r) return;
    const next = !this.cameraEnabled();
    await r.localParticipant.setCameraEnabled(next);
    this.cameraEnabled.set(next);
    if (next) {
      const pub = r.localParticipant.getTrackPublication(Track.Source.Camera);
      if (pub?.track?.mediaStreamTrack)
        this.localVideoTrack.set(pub.track.mediaStreamTrack);
    } else {
      this.localVideoTrack.set(null);
    }
  }

  async shareLink() {
    const url = this.shareUrl;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      this.error.set(null);
      const toast = await this.toastCtrl.create({
        message: 'Ссылка скопирована',
        duration: 2000,
        color: 'success',
      });
      await toast.present();
    } else {
      this.error.set('Скопируйте ссылку: ' + url);
    }
  }

  /** Показать выбор источника для шаринга экрана (вкладка / окно / весь экран) */
  async chooseScreenShareSource(): Promise<void> {
    const sheet = await this.actionSheetCtrl.create({
      header: 'Что показать?',
      buttons: [
        {
          text: 'Текущая вкладка',
          icon: 'copy-outline',
          handler: () => this.toggleScreenShare(true, { preferCurrentTab: true }),
        },
        {
          text: 'Окно или экран',
          icon: 'desktop-outline',
          handler: () => this.toggleScreenShare(true),
        },
        { text: 'Отмена', role: 'cancel' },
      ],
    });
    await sheet.present();
  }

  async toggleScreenShare(
    enable?: boolean,
    captureOptions?: ScreenShareCaptureOptions
  ): Promise<void> {
    const r = this.room();
    if (!r) return;
    const next = enable ?? !this.screenShareEnabled();
    if (
      typeof navigator !== 'undefined' &&
      !navigator.mediaDevices?.getDisplayMedia &&
      next
    ) {
      this.error.set('Шаринг экрана не поддерживается в этом браузере');
      return;
    }
    try {
      await r.localParticipant.setScreenShareEnabled(next, next ? captureOptions : undefined);
      this.screenShareEnabled.set(next);
      this.updateRemoteParticipants(r);
      if (next) {
        const toast = await this.toastCtrl.create({
          message: 'Экран транслируется',
          duration: 2000,
          color: 'success',
        });
        await toast.present();
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('Permission') || msg.includes('cancel')) return;
      this.error.set(msg);
      console.error('Screen share error:', e);
    }
  }

  /** Полноэкранный режим для блока с демонстрацией экрана */
  async enterFullscreen(): Promise<void> {
    const el = typeof document !== 'undefined' ? document.getElementById('main-screen-share') : null;
    if (!el?.requestFullscreen) return;
    try {
      await el.requestFullscreen();
    } catch (e) {
      console.warn('Fullscreen failed', e);
    }
  }

  /** Свернуть полноэкранный режим */
  async exitFullscreen(): Promise<void> {
    if (typeof document === 'undefined' || !document.exitFullscreen) return;
    try {
      await document.exitFullscreen();
    } catch (e) {
      console.warn('Exit fullscreen failed', e);
    }
  }

  /** Переключить полноэкранный режим блока демонстрации */
  toggleFullscreen(): void {
    if (this.isFullscreen()) {
      this.exitFullscreen();
    } else {
      this.enterFullscreen();
    }
  }

  /** Вернуться в привязанный чат (имя комнаты LiveKit ≠ id беседы). */
  goToChat(): void {
    const fromLink = this.linkedConversationId();
    if (fromLink) {
      void this.router.navigate(['/chat/tabs/chats', fromLink]);
      return;
    }
    const livekitName = this.route.snapshot.paramMap.get('roomId') ?? this.roomName?.trim();
    if (!livekitName) {
      void this.router.navigate(['/chat/tabs/chats']);
      return;
    }
    if (typeof localStorage === 'undefined' || !localStorage.getItem('auth_token')?.trim()) {
      void this.router.navigate(['/chat/tabs/chats']);
      return;
    }
    this.chatApi.getConversationIdByLivekitRoom(livekitName).subscribe({
      next: (res) => {
        if (res?.conversationId) {
          void this.router.navigate(['/chat/tabs/chats', res.conversationId]);
        } else {
          void this.router.navigate(['/chat/tabs/chats']);
        }
      },
      error: () => {
        void this.router.navigate(['/chat/tabs/chats']);
      },
    });
  }

  async sendRoomChat(): Promise<void> {
    const r = this.room();
    const text = this.roomChatDraft().trim();
    if (!r || !text) return;
    try {
      await r.localParticipant.sendText(text, { topic: 'room-chat' });
      const name = r.localParticipant.name ?? r.localParticipant.identity;
      this.roomChatMessages.update((list) =>
        list.concat([
          { identity: r.localParticipant.identity, name, text, timestamp: Date.now() },
        ])
      );
      this.roomChatDraft.set('');
    } catch (err) {
      console.error('Room chat send error', err);
    }
  }

  async leave() {
    const r = this.room();
    if (r) {
      r.unregisterTextStreamHandler('room-chat');
      await r.localParticipant.setScreenShareEnabled(false).catch(() => {});
      r.disconnect();
      this.room.set(null);
      this.localVideoTrack.set(null);
      this.localAudioTrack.set(null);
      this.screenShareEnabled.set(false);
      this.remoteParticipants.set(new Map());
      this.activeSpeakerIdentities.set(new Set());
      this.videoStreamCache.clear();
      this.joined.set(false);
    }
    const audioEls = (this as { _remoteAudioElements?: HTMLAudioElement[] })._remoteAudioElements;
    if (audioEls) {
      audioEls.forEach((el) => el.remove());
      (this as { _remoteAudioElements?: HTMLAudioElement[] })._remoteAudioElements = [];
    }
    this.goToChat();
  }

  ngOnDestroy() {
    if (typeof document !== 'undefined') {
      document.removeEventListener('fullscreenchange', this.fullscreenChangeHandler);
    }
    this.room()?.disconnect();
  }
}
