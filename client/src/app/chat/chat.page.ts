import { CommonModule } from '@angular/common';
import {
  ApplicationRef,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  Injector,
  signal,
  ViewChild,
  ElementRef,
  OnDestroy,
  AfterViewInit,
  HostBinding,
  afterNextRender,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  IonButton,
  IonButtons,
  IonIcon,
  IonItem,
  IonLabel,
  IonPopover,
  IonSpinner,
  IonModal,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonList,
  IonAvatar,
  IonProgressBar,
  IonSkeletonText,
  AlertController,
  ToastController,
  ModalController,
} from '@ionic/angular/standalone';
import {
  GalleryExpandOrigin,
  PhotoGalleryModalComponent,
} from '../shared/photo-gallery-modal/photo-gallery-modal.component';
import {
  parseDirectBlockStatus,
  peerRestrictsViewerInDirect,
  type DirectBlockStatus,
} from '../shared/direct-block-status';
import { addIcons } from 'ionicons';
import {
  sendOutline,
  videocamOutline,
  searchOutline,
  ellipsisHorizontalOutline,
  chevronDownOutline,
  attachOutline,
  micOutline,
  happyOutline,
  checkmarkDoneOutline,
  personCircleOutline,
  peopleOutline,
  bookmarkOutline,
  closeCircle,
  imageOutline,
  personAddOutline,
  personRemoveOutline,
  pencilOutline,
  logOutOutline,
  trashOutline,
  createOutline,
  checkmarkOutline,
  closeOutline,
  arrowUndoOutline,
  play,
  pause,
  flagOutline,
  arrowRedoOutline,
  pinOutline,
  starOutline,
  star,
} from 'ionicons/icons';
import {
  ChatApiService,
  type ConversationListItem,
  type FriendshipRelation,
} from '../services/chat-api.service';
import { ConversationListStoreService } from '../services/conversation-list-store.service';
import { ConversationListRefreshService } from '../services/conversation-list-refresh.service';
import { ContactsRealtimeService } from '../services/contacts-realtime.service';
import {
  ChatSocketService,
  type SearchResult,
  type IncomingChatMessage,
  type MessageReactionGroup,
  type PinnedMessagePreview,
} from '../services/chat-socket.service';
import { ProfileReturnConversationService } from '../services/profile-return-conversation.service';
import { MediaService } from '../services/media.service';
import type { ChatMessageAttachment } from '../services/chat-socket.service';
import { VoiceRecorderService } from '../services/voice-recorder.service';
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { DomSanitizer, SafeUrl } from '@angular/platform-browser';
import { environment } from '../../environments/environment';
import { firstValueFrom, forkJoin, of, Subject, Subscription } from 'rxjs';
import { catchError, distinctUntilChanged, map, switchMap, takeUntil, tap } from 'rxjs/operators';
import { EmojiPopoverComponent } from './emoji/emoji-popover.component';
import { ReportModalComponent } from '../reports/report-modal.component';
import {
  ChatThreadCacheService,
  type CachedChatMessage,
  type CachedChatThreadState,
} from './chat-thread-cache.service';
import { ChatDraftLocalStorageService } from '../services/chat-draft-local-storage.service';
import { ChatAttachmentMediaCacheService } from '../services/chat-attachment-media-cache.service';
import { ChatMessageFormatPipe } from './chat-message-format.pipe';
import { ForwardPickChatModalComponent } from './forward-pick-chat-modal.component';
import { conversationListPreviewText } from '../shared/conversation-preview';
import { formatChatLastSeen } from '../shared/format-last-seen';

/** Заметный свайп влево, чтобы не цеплять ответ при лёгком касании/скролле. */
const SWIPE_REPLY_THRESHOLD = 92;
const SWIPE_HORIZONTAL_MIN = 28;
/** Вертикаль доминирует — это скролл, не свайп «ответить». */
const SWIPE_CANCEL_IF_DY_DOMINATES_PX = 22;
/** Размер страницы истории (`limit` listMessages) — границы батчей для триггера по вьюпорту. */
const OLDER_HISTORY_PAGE_SIZE = 50;
/** Совпадает с `chat.page.scss`: узкая колонка чата — камера в меню «Ещё». */
const CHAT_HEADER_COMPACT_MEDIA = '(max-width: 900px)';

function parseFriendshipRelation(raw: unknown): FriendshipRelation {
  if (
    raw === 'none' ||
    raw === 'accepted' ||
    raw === 'pending_sent' ||
    raw === 'pending_received'
  ) {
    return raw;
  }
  return 'none';
}

export interface ReplyToSnapshot {
  id: string;
  content: string;
  senderId: string;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  seq: number;
  content: string;
  attachments?: ChatMessageAttachment[];
  createdAt: string;
  editedAt?: string | null;
  replyToId?: string | null;
  replyTo?: ReplyToSnapshot;
  forwardedFrom?: { messageId: string; senderId: string; senderDisplayName: string };
  reactions?: MessageReactionGroup[];
}

export interface MessageReader {
  userId: string;
  lastReadSeq: number;
  displayName: string;
  username?: string | null;
  avatarUrl?: string | null;
}

/** Участник чата в `participantsMap`. */
export type ChatParticipantInfo = {
  displayName: string;
  username?: string | null;
  avatarUrl?: string | null;
  /** ISO из API (`conversation:get`), если пользователь уже бывал офлайн. */
  lastSeenAt?: string | null;
};

@Component({
  selector: 'app-chat',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  templateUrl: './chat.page.html',
  styleUrls: ['./chat.page.scss'],
  imports: [
    CommonModule,
    IonButtons,
    IonButton,
    IonIcon,
    IonItem,
    IonLabel,
    IonPopover,
    IonSpinner,
    IonModal,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonContent,
    IonList,
    IonAvatar,
    IonProgressBar,
    IonSkeletonText,
    EmojiPopoverComponent,
    ChatMessageFormatPipe,
  ],
})
export class ChatPage implements AfterViewInit, OnDestroy {
  /** Строки-заглушки при загрузке истории: крупная область контента рисуется сразу (LCP), а не после ответа сокета. */
  readonly loadSkeletonRows = [0, 1, 2, 3, 4, 5] as const;
  @ViewChild(IonContent) private content?: IonContent;
  @ViewChild('scrollContainer') private scrollContainerRef?: ElementRef<HTMLElement>;
  @ViewChild('addFriendPopover') private addFriendPopover?: IonPopover;
  @ViewChild('emojiPopover') private emojiPopover?: IonPopover;
  @ViewChild('draftInput') private draftInputRef?: ElementRef<HTMLTextAreaElement>;
  private contentScrollEl: HTMLElement | null = null;

  /**
   * Рост высоты ленты (lazy-картинки, декод и т.д.) после скролла к низу сдвигает контент:
   * если держим низ, догоняем scrollTop.
   */
  private lastScrollBottomMetrics: { top: number; max: number } | null = null;
  private bottomPinResizeObserver: ResizeObserver | null = null;
  private bottomPinDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * iOS: не поджимать низ на каждый ResizeObserver сразу после программного скролла при входе —
   * иначе WKWebView дёргается при дорисовке медиа.
   */
  private chatScrollLayoutCooldownUntilMs = 0;
  private chatHeaderCompactMql: MediaQueryList | null = null;
  private onChatHeaderCompactChange: ((this: MediaQueryList, ev: MediaQueryListEvent) => void) | null = null;

  /** Свайп влево для ответа: состояние жеста на контейнере прокрутки (capture phase). */
  private swipeRow: HTMLElement | null = null;
  private swipeStartX = 0;
  private swipeStartY = 0;
  private swipeCurrentX = 0;
  private swipeIsHorizontal = false;
  private swipeBoundTouchStart = (e: TouchEvent) => this.onSwipeTouchStart(e);
  private swipeBoundTouchMove = (e: TouchEvent) => this.onSwipeTouchMove(e);
  private swipeBoundTouchEnd = (e: TouchEvent) => this.onSwipeTouchEnd(e);

  private api = inject(ChatApiService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private alertCtrl = inject(AlertController);
  private toastCtrl = inject(ToastController);
  private modalCtrl = inject(ModalController);
  private chatSocket = inject(ChatSocketService);
  private convListRefresh = inject(ConversationListRefreshService);
  private convListStore = inject(ConversationListStoreService);
  private contactsRt = inject(ContactsRealtimeService);
  private profileReturn = inject(ProfileReturnConversationService);
  private threadCache = inject(ChatThreadCacheService);
  private draftStorage = inject(ChatDraftLocalStorageService);
  private attachmentBlobCache = inject(ChatAttachmentMediaCacheService);
  private mediaService = inject(MediaService);
  private voiceRecorder = inject(VoiceRecorderService);
  private sanitizer = inject(DomSanitizer);
  private appRef = inject(ApplicationRef);
  private injector = inject(Injector);
  private destroy$ = new Subject<void>();
  /** Отмена предыдущей цепочки load() при смене чата. */
  private loadPipelineSub: Subscription | null = null;
  private historyOlderSub: Subscription | null = null;
  private historyNewerSub: Subscription | null = null;
  /** Следующая «страница» истории уже с сервера; подмешивается при скролле вверх без ожидания сети. */
  private prefetchedOlderDesc: (IncomingChatMessage & { id: string })[] | null = null;
  /** `oldestMessageId` на момент запроса префетча (курсор `before`); пока не совпадает — буфер не применяем. */
  private prefetchOlderBeforeId: string | null = null;
  private prefetchOlderSub: Subscription | null = null;
  /** Троттлинг авто-пометки прочитанным у нижней границы / потоке входящих. */
  private lastAutoMarkAsReadAtMs = 0;
  private autoMarkAsReadThrottleMs = 400;
  /**
   * Уже инициирован markAsRead до этого seq (до прихода ack и обновления participantsWithReadAt).
   * Снимает дубли conversation:read, когда message$ и скролл дергают markReadSeq с одним seq.
   */
  private pendingMarkReadSeqByConvId = new Map<string, number>();
  /** Дебаунс пометки прочитанным по позиции скролла (как в Telegram). */
  private readCursorScrollTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly readViewportMarginPx = 12;
  /**
   * Старые → новые страницы по `OLDER_HISTORY_PAGE_SIZE`: [0] совпадает с верхней (самой старой) порцией в списке.
   * Автодогрузка: во вьюпорте есть сообщение из segments[0]; следующая страница — только после выхода из [0] и нового входа (arm).
   */
  private olderHistoryPageSegments: Set<string>[] = [];
  private olderTopSegmentArmedForNextLoad = true;
  private olderAutoloadLayoutSuppressFrames = 0;
  /** Не пускать частые сетевые запросы без готового буфера. */
  private lastOlderHistoryScrollTriggerAtMs = 0;

  /**
   * После программного скролла при открытии чата IonContent шлёт ionScroll;
   * без этого флага сразу срабатывает пометка прочитанным по вьюпорту / «внизу».
   */
  private suppressReadSyncFromScroll = false;
  private programmaticScrollSuppressTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Если открыли чат с непрочитанными и встали на «последнее прочитанное»,
   * не двигаем read-cursor по вьюпорту, пока scrollTop не изменился (реальный скролл).
   */
  private unreadEntryLandingScrollTop: number | null = null;

  private draftPersistTimer: ReturnType<typeof setTimeout> | null = null;

  /** Ключи вложений, у которых не загрузилась картинка */
  readonly brokenImageKeys = signal<Set<string>>(new Set());
  /** Ключи картинок в сообщениях, для которых сработал `load` (до этого в пузыре — лоадер). */
  readonly mediaImageLoadedKeys = signal<Set<string>>(new Set());
  /**
   * Object URL из IndexedDB для вложений — после перезапуска приложения картинки/видео/голос
   * показываются без повторной загрузки по сети.
   */
  private readonly localAttachmentBlobUrls = signal<Record<string, string>>({});
  private attachmentWarmSeq = 0;
  private attachmentWarmDebounce: ReturnType<typeof setTimeout> | null = null;

  /** Скрытый input для выбора файла */
  private fileInput: HTMLInputElement | null = null;
  /** Вложения, загруженные и ожидающие отправки (превью перед Send) */
  pendingAttachments = signal<ChatMessageAttachment[]>([]);
  uploadingAttachment = signal(false);
  /** Прогресс чанковой загрузки: ключ → { progress 0..1, fileName } */
  uploadProgress = signal<Record<string, { progress: number; fileName: string }>>({});
  /** Массив для отображения прогресса в шаблоне */
  uploadProgressEntries = computed(() => {
    const m = this.uploadProgress();
    return Object.entries(m).map(([key, v]) => ({ key, fileName: v.fileName, progress: v.progress }));
  });

  conversationId = signal<string>('');
  /** Имя группы (только для group). Для direct — null. */
  groupName = signal<string | null>(null);
  /** ID группы (только для group). Для навигации на страницу группы. */
  groupId = signal<string | null>(null);
  /** Аватар группы (как в списке чатов слева). */
  groupAvatarUrl = signal<string | null>(null);
  /** Роль текущего пользователя в группе (из conversation:get). */
  groupMyRole = signal<'admin' | 'member' | null>(null);
  /** Личный чат: собеседник заблокировал вас — нельзя писать (сервер тоже отклоняет). */
  directCannotSend = signal(false);
  /** Личный чат: блокировка с вашей стороны (`conversation:get` → `directBlockStatus`). */
  directBlockStatus = signal<DirectBlockStatus | null>(null);
  /** Личный чат: заявка в контакты с собеседником (`conversation:get` → `friendshipWithPartner`). */
  friendshipWithPartner = signal<FriendshipRelation | null>(null);
  /** Для группового чата — участники (senderId → профиль). */
  conversationType = signal<'direct' | 'group' | 'self'>('direct');
  participantsMap = signal<Map<string, ChatParticipantInfo>>(new Map());
  /** userId → lastReadSeq (cursor), для определения прочитанности сообщений */
  participantsWithReadAt = signal<Map<string, number | null>>(new Map());
  loading = signal(false);
  sending = signal(false);
  draft = signal('');
  currentUserId = signal<string | null>(null);
  /** Идентификаторы пользователей, которые сейчас печашут (для отображения «печатает…») */
  typingUserIds = signal<Set<string>>(new Set());

  messages = signal<ChatMessage[]>([]);

  /**
   * Сообщения по календарным дням. Обёртка `.tg-day-section` нужна для `position: sticky` у даты:
   * иначе липкая зона — вся лента, и при скролле вниз все подписи скапливаются друг на друга.
   */
  readonly messageDaySections = computed(() => {
    const list = this.messages();
    type Item = { message: ChatMessage; globalIndex: number };
    type Section = { dateKey: string; label: string; items: Item[] };
    const sections: Section[] = [];
    for (let i = 0; i < list.length; i++) {
      const message = list[i]!;
      const dateKey = new Date(message.createdAt).toDateString();
      const last = sections[sections.length - 1];
      if (!last || last.dateKey !== dateKey) {
        sections.push({
          dateKey,
          label: this.formatDateSeparator(message.createdAt),
          items: [{ message, globalIndex: i }],
        });
      } else {
        last.items.push({ message, globalIndex: i });
      }
    }
    return sections;
  });

  /** Есть ли ещё более старые сообщения наверху. */
  hasMoreHistory = signal(true);
  /** Сейчас идёт догрузка старой истории. */
  loadingHistory = signal(false);
  /** ID самого старого загруженного сообщения (для cursor before). */
  private oldestMessageId: string | null = null;
  /** ID самого нового загруженного сообщения (для cursor after). */
  private newestMessageId: string | null = null;
  /** Флаг: находимся ли сейчас у самого низа. */
  isAtBottom = signal(true);
  /** Показывать ли кнопку "вниз к последним сообщениям". */
  showScrollToBottomButton = signal(false);
  /** Есть ли ещё более новые сообщения внизу. */
  hasMoreNewerHistory = signal(false);
  /** Сейчас идёт догрузка более новых сообщений. */
  loadingNewerHistory = signal(false);

  // Поиск по сообщениям
  searchOpen = signal(false);
  searchQuery = signal('');
  searchResults = signal<SearchResult[]>([]);
  searchLoading = signal(false);
  highlightedMessageId = signal<string | null>(null);
  private searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  /** Долгое нажатие: id сообщения, для которого открыто контекстное меню (остальной чат затемнён). */
  messageContextMessageId = signal<string | null>(null);
  /** Сообщение закреплено в этом чате (для всех участников). */
  pinnedMessage = signal<PinnedMessagePreview | null>(null);
  /** Состояние «в избранном» для текущего контекстного меню (null — ещё не загрузили). */
  contextMenuSaved = signal<boolean | null>(null);

  /** Быстрые реакции в полоске над пузырём при открытом контекстном меню. */
  readonly quickReactionEmojis: readonly string[] = ['👍', '❤️', '😂', '😮', '😢', '🔥', '🙏'];

  /** Модалка: кто прочитал сообщение. */
  readersModalOpen = signal(false);
  readersModalMessageId = signal<string | null>(null);

  /** Sheet-модалка: полный список эмодзи для реакции («ещё»). */
  reactionEmojiModalOpen = signal(false);
  reactionEmojiModalMessage = signal<ChatMessage | null>(null);
  /** Breakpoints для ion-modal в режиме нижнего sheet (0 — сдвиг вниз закрывает). */
  readonly reactionEmojiModalBreakpoints: readonly number[] = [0, 1];

  @HostBinding('class.tg-context-open') get isContextOpen(): boolean {
    return !!this.messageContextMessageId();
  }

  /** Сообщение, для которого открыта модалка. */
  private readersModalMessage = computed<ChatMessage | undefined>(() => {
    const id = this.readersModalMessageId();
    if (!id) return undefined;
    return this.messages().find((msg) => msg.id === id);
  });

  /** Все читатели для модалки (по message id). */
  readersAllForModal = computed(() => this.getMessageReaders(this.readersModalMessage() ?? undefined));
  /** ID сообщения, которое сейчас редактируется (текст в поле ввода). */
  editingMessageId = signal<string | null>(null);
  /** Сообщение, на которое отвечаем (превью над полем ввода). */
  replyToMessage = signal<ChatMessage | null>(null);
  /** Режим выбора сообщений. */
  selectionMode = signal(false);
  /** Выбранные id сообщений в режиме выбора. */
  selectedMessageIds = signal<Set<string>>(new Set());

  // Голосовые: временно выкл. (кнопка микрофона в футере). Включить: Capacitor.isNativePlatform().
  readonly voiceRecordButtonEnabled = false;
  voiceRecording = signal(false);
  voiceCancelling = signal(false);
  voiceDurationMs = signal(0);
  voiceLevel = signal(0); // 0..1 для анимации
  private voiceStartX = 0;
  private voiceStartY = 0;
  private voiceTimer: ReturnType<typeof setInterval> | null = null;
  private voiceGestureActive = false;
  // Глобальные обработчики используем через PointerEvent, но типизируем параметр шире,
  // чтобы не ругался TS при использовании в addEventListener.
  private voiceGlobalEnd = (ev: Event) => this.onVoiceGlobalEnd(ev as PointerEvent);
  private voiceGlobalMove = (ev: Event) => this.onVoiceGlobalMove(ev as PointerEvent);

  // Voice playback
  private voiceAudio: HTMLAudioElement | null = null;
  /** Текущее выбранное голосовое (может быть на паузе). */
  private voiceActiveMessageId = signal<string | null>(null);
  private voiceTimeMs = signal(0);
  private voiceRaf: number | null = null;
  private voiceBarsCache = new Map<string, number[]>();

  /** Вы заблокировали собеседника — показываем панель «Разблокировать» вместо ввода. */
  readonly directIBlocked = computed(() => {
    const st = this.directBlockStatus();
    return (
      this.conversationType() === 'direct' &&
      (st === 'i_blocked' || st === 'mutual_blocked')
    );
  });

  canSend = computed(
    () =>
      (!!this.draft().trim() || (this.pendingAttachments().length > 0 && !this.editingMessageId())) &&
      !this.sending() &&
      !this.uploadingAttachment() &&
      !this.directCannotSend() &&
      !this.directIBlocked(),
  );

  /** ID собеседника в личном чате (для «Добавить в контакты»). */
  chatPartnerId = computed(() => {
    if (this.conversationType() !== 'direct') return null;
    const cur = this.currentUserId();
    const map = this.participantsMap();
    const other = [...map.keys()].find((uid) => uid !== cur);
    return other ?? null;
  });

  /**
   * Связь контактов с собеседником: приоритет у `contacts:sync`, иначе из conversation:get.
   */
  readonly partnerFriendshipRelation = computed((): FriendshipRelation => {
    const partner = this.chatPartnerId();
    const base = this.friendshipWithPartner();
    if (this.conversationType() !== 'direct' || !partner) {
      return base ?? 'none';
    }
    const fromRt = this.contactsRt.relationWithPeer(partner);
    if (fromRt !== undefined) return fromRt;
    return base ?? 'none';
  });

  /** Никнейм собеседника в личном чате — для экрана «Информация». */
  directPartnerUsername = computed(() => {
    const id = this.chatPartnerId();
    if (!id) return null;
    return this.participantsMap().get(id)?.username ?? null;
  });

  /** ID контактов (для отображения «Удалить из контактов» вместо «Добавить»). */
  friendIds = signal<Set<string>>(new Set());

  /** Собеседник уже в контактах. */
  isPartnerFriend = computed(() => {
    const partner = this.chatPartnerId();
    const ids = this.friendIds();
    return partner ? ids.has(partner) : false;
  });

  /** «Добавить в контакты» в меню чата — только если нет блокировки ни с одной стороны. */
  canRequestFriendInDirectChat = computed(() => {
    if (this.conversationType() !== 'direct') return false;
    if (this.isPartnerFriend()) return false;
    const fr = this.partnerFriendshipRelation();
    if (fr === 'pending_sent' || fr === 'pending_received') return false;
    return this.directBlockStatus() === 'none';
  });

  canRevokeFriendRequestInDirectChat = computed(() => {
    if (this.conversationType() !== 'direct') return false;
    if (this.directBlockStatus() !== 'none') return false;
    return this.partnerFriendshipRelation() === 'pending_sent';
  });

  canAcceptFriendRequestInDirectChat = computed(() => {
    if (this.conversationType() !== 'direct') return false;
    if (this.directBlockStatus() !== 'none') return false;
    return this.partnerFriendshipRelation() === 'pending_received';
  });

  canDeclineFriendRequestInDirectChat = computed(() => {
    if (this.conversationType() !== 'direct') return false;
    if (this.directBlockStatus() !== 'none') return false;
    return this.partnerFriendshipRelation() === 'pending_received';
  });

  /** Меню «Ещё» только если есть действия (не показывать пустой popover). */
  chatMoreMenuHasItems = computed(() => {
    const t = this.conversationType();
    if (t === 'group') return !!this.groupId();
    if (t === 'direct') {
      const pid = this.chatPartnerId();
      if (!pid) return false;
      return (
        this.isPartnerFriend() ||
        this.canRequestFriendInDirectChat() ||
        this.canRevokeFriendRequestInDirectChat() ||
        this.canAcceptFriendRequestInDirectChat() ||
        this.canDeclineFriendRequestInDirectChat()
      );
    }
    return false;
  });

  /** Узкая шапка: камера уходит в popover. */
  readonly compactChatHeader = signal(
    typeof matchMedia !== 'undefined' && matchMedia(CHAT_HEADER_COMPACT_MEDIA).matches,
  );

  /** Кнопка «⋯» и popover: есть пункты или на мобильной ширине нужна камера внутри меню. */
  chatMoreMenuShown = computed(() => this.chatMoreMenuHasItems() || this.compactChatHeader());

  /** Модал «Добавить участника» в группу. */
  addMemberModalOpen = signal(false);
  /** Список контактов для выбора в модале добавления участника. */
  addMemberFriends = signal<{ id: string; displayName: string; username?: string | null; avatarUrl?: string | null }[]>([]);
  /** ID пользователя, которого сейчас добавляем (показ спиннера). */
  addingMemberUserId = signal<string | null>(null);
  /** Контакты, которых ещё нет в группе (по participantsMap). */
  friendsNotInGroup = computed(() => {
    const members = new Set(this.participantsMap().keys());
    return this.addMemberFriends().filter((f) => !members.has(f.id));
  });

  /** Сообщение, для которого открыто контекстное меню (по messageContextMessageId). */
  contextMessage = computed(() => {
    const id = this.messageContextMessageId();
    return id ? this.messages().find((msg) => msg.id === id) ?? null : null;
  });

  /** Первые 5 аватаров в контекстном меню (на основе текущего ctxMsg). */
  readersPreviewForContext = computed(() => this.getMessageReaders(this.contextMessage() ?? undefined).slice(0, 5));

  /** Заголовок чата: для группы — имя группы, для диалога — имя собеседника, для избранного — Избранное. */
  title = computed(() => {
    const type = this.conversationType();
    if (type === 'self') return 'Избранное';
    if (type === 'group') return this.groupName() ?? 'Группа';
    const cur = this.currentUserId();
    const map = this.participantsMap();
    const other = [...map.entries()].find(([userId]) => userId !== cur);
    return other?.[1]?.displayName ?? 'Чат';
  });

  /**
   * Собеседник скрывает у вас онлайн/last seen, если вы у него в блоке или взаимный блок.
   * Если заблокировали только вы — подпись в шапке показываем.
   */
  readonly directHidePeerPresence = computed(() =>
    peerRestrictsViewerInDirect(this.directBlockStatus()),
  );

  /**
   * Подзаголовок шапки только для личного чата: «в сети», «был(а) в сети …» или «не в сети».
   * Для group/self не используется.
   */
  directChatSubtitle = computed(() => {
    if (this.conversationType() !== 'direct') return null;
    if (!this.currentUserId()) return null;
    const partnerId = this.chatPartnerId();
    if (!partnerId) return null;
    if (this.directHidePeerPresence()) return null;
    if (this.chatSocket.onlineUserIds().has(partnerId)) return 'в сети';
    const iso =
      this.chatSocket.lastSeenAtForUser(partnerId) ?? this.participantsMap().get(partnerId)?.lastSeenAt ?? null;
    if (iso) {
      const formatted = formatChatLastSeen(iso);
      if (formatted) return `был(а) в сети ${formatted}`;
    }
    return 'не в сети';
  });

  /** URL аватара в шапке (как в боковом списке: direct → собеседник, group → группа). */
  headerAvatarUrl = computed((): string | null => {
    const type = this.conversationType();
    if (type === 'self') return null;
    if (type === 'group') return this.groupAvatarUrl();
    const partnerId = this.chatPartnerId();
    return partnerId ? this.participantsMap().get(partnerId)?.avatarUrl ?? null : null;
  });

  /** Зелёная точка «в сети» у аватара (только личный чат, по сокету). */
  headerPeerOnline = computed(() => {
    if (this.conversationType() !== 'direct') return false;
    if (this.directHidePeerPresence()) return false;
    const partnerId = this.chatPartnerId();
    return partnerId ? this.chatSocket.onlineUserIds().has(partnerId) : false;
  });

  isGroupAdmin = computed(() => this.groupMyRole() === 'admin');

  constructor() {
    addIcons({
      sendOutline,
      videocamOutline,
      searchOutline,
      ellipsisHorizontalOutline,
      chevronDownOutline,
      attachOutline,
      micOutline,
      happyOutline,
      checkmarkDoneOutline,
      personCircleOutline,
      peopleOutline,
      bookmarkOutline,
      closeCircle,
      imageOutline,
      personAddOutline,
      personRemoveOutline,
      pencilOutline,
      logOutOutline,
      trashOutline,
      createOutline,
      checkmarkOutline,
      closeOutline,
      arrowUndoOutline,
      arrowRedoOutline,
      play,
      pause,
      flagOutline,
      pinOutline,
      starOutline,
      star,
    });
    const id = this.route.snapshot.paramMap.get('conversationId') ?? '';
    this.conversationId.set(id);
    this.api.getMeForChatLoad().subscribe({
      next: (u) => this.currentUserId.set(u?.id ?? null),
      error: () => {},
    });
    const token = localStorage.getItem('auth_token');
    if (token) this.chatSocket.connect(token);

    this.chatSocket.message$.pipe(takeUntil(this.destroy$)).subscribe((msg) => {
      this.threadCache.applyIncomingMessage(msg as IncomingChatMessage & { id: string });
      if (msg.conversationId !== this.conversationId()) return;
      this.messages.update((list) => [
        ...list,
        { ...msg, reactions: msg.reactions ?? [] } as ChatMessage,
      ]);
      this.appendIncomingMessageToNewestHistoryPageSegment(msg.id);
      // Автоскролл при входящих не делаем — только при своей отправке (send / голос).
      // Нельзя вызывать isNearBottom() сразу после update: scrollHeight ещё без нового пузыря,
      // кажется что «у низа», и уходит markRead до фактического показа — у отправителя ложные галочки.
      const convId = msg.conversationId;
      const syncReadAfterIncomingLayout = (): void => {
        if (!this.conversationId() || this.conversationId() !== convId) return;
        // Только по видимой области — не lastSeq: при «near bottom» по px (до 120)
        // новый пузырь может быть ещё ниже вьюпорта, а markReadLatest давал ложные галочки.
        const seq = this.computeMaxReadSeqFromViewport();
        if (Number.isFinite(seq) && seq > 0) {
          this.markReadSeq(convId, seq);
        }
      };
      requestAnimationFrame(() => requestAnimationFrame(syncReadAfterIncomingLayout));
    });

    this.chatSocket.typing$.pipe(takeUntil(this.destroy$)).subscribe(({ conversationId, userId, isTyping }) => {
      if (conversationId !== this.conversationId()) return;
      this.typingUserIds.update((set) => {
        const next = new Set(set);
        if (isTyping) next.add(userId);
        else next.delete(userId);
        return next;
      });
    });

    this.chatSocket.readStatus$.pipe(takeUntil(this.destroy$)).subscribe(({ conversationId, userId, lastReadSeq }) => {
      this.threadCache.applyReadStatus(conversationId, userId, lastReadSeq);
      if (conversationId !== this.conversationId()) return;
      const me = this.currentUserId();
      if (me && userId === me) {
        const p = this.pendingMarkReadSeqByConvId.get(conversationId) ?? 0;
        this.pendingMarkReadSeqByConvId.set(conversationId, Math.max(p, lastReadSeq));
      }
      this.participantsWithReadAt.update((map) => {
        const next = new Map(map);
        next.set(userId, lastReadSeq);
        return next;
      });
    });

    this.chatSocket.messageDeleted$.pipe(takeUntil(this.destroy$)).subscribe(({ conversationId, messageIds }) => {
      this.threadCache.applyMessageDeleted(conversationId, messageIds);
      if (conversationId !== this.conversationId()) return;
      const idsSet = new Set(messageIds);
      const pinId = this.pinnedMessage()?.id;
      if (pinId && idsSet.has(pinId)) {
        this.pinnedMessage.set(null);
      }
      this.messages.update((list) => list.filter((m) => !idsSet.has(m.id)));
      this.pruneOlderHistoryPageSegments(idsSet);
      this.selectedMessageIds.update((set) => {
        const next = new Set(set);
        messageIds.forEach((id) => next.delete(id));
        return next;
      });
    });

    this.chatSocket.messageUpdated$.pipe(takeUntil(this.destroy$)).subscribe(({ conversationId, message }) => {
      this.threadCache.applyMessageUpdated(conversationId, message as IncomingChatMessage & { id: string });
      if (conversationId !== this.conversationId()) return;
      this.messages.update((list) =>
        list.map((m) =>
          m.id === message.id
            ? {
                ...m,
                content: message.content,
                attachments: message.attachments,
                replyToId: message.replyToId,
                replyTo: message.replyTo,
                editedAt: message.editedAt ?? null,
                forwardedFrom: message.forwardedFrom,
                reactions: message.reactions ?? m.reactions ?? [],
              }
            : m,
        ),
      );
    });

    this.chatSocket.conversationPinned$.pipe(takeUntil(this.destroy$)).subscribe(({ conversationId, pinnedMessage: p }) => {
      this.threadCache.setPinnedMessage(conversationId, p);
      if (conversationId !== this.conversationId()) return;
      this.pinnedMessage.set(p);
    });

    this.chatSocket.messageReactions$.pipe(takeUntil(this.destroy$)).subscribe(({ conversationId, messageId, reactions }) => {
      this.threadCache.applyMessageReactions(conversationId, messageId, reactions);
      if (conversationId !== this.conversationId()) return;
      this.messages.update((list) =>
        list.map((m) =>
          m.id === messageId ? { ...m, reactions: reactions.slice() } : m,
        ),
      );
    });

    this.convListRefresh.listInvalidate$.pipe(takeUntil(this.destroy$)).subscribe(() => {
      this.refreshConversationMeta();
    });

    this.chatSocket.friendshipChanged$.pipe(takeUntil(this.destroy$)).subscribe((ev) => {
      const id = this.conversationId();
      if (!id) return;
      const partner = this.chatPartnerId();
      if (
        ev.kind === 'unblocked' &&
        (ev.conversationId === id || (partner && ev.unblockedByUserId === partner))
      ) {
        this.refreshConversationMeta();
      }
      if (ev.kind === 'blocked' && (ev.conversationId === id || (partner && ev.blockedByUserId === partner))) {
        this.refreshConversationMeta();
      }
    });

    this.contactsRt.contactsSync$.pipe(takeUntil(this.destroy$)).subscribe((p) => {
      const partner = this.chatPartnerId();
      if (!partner || p.peerUserId !== partner) return;
      if (p.relationWithPeer === 'accepted') {
        this.api.listFriends().subscribe({
          next: (friends) => this.friendIds.set(new Set((friends ?? []).map((f) => f.id))),
          error: () => {},
        });
      }
    });

    effect(() => {
      this.messages();
      this.currentUserId();
      if (this.attachmentWarmDebounce != null) {
        clearTimeout(this.attachmentWarmDebounce);
      }
      this.attachmentWarmDebounce = setTimeout(() => {
        this.attachmentWarmDebounce = null;
        void this.runWarmAttachmentBlobsFromIdb();
      }, 24);
    });
  }

  ngAfterViewInit(): void {
    if (typeof matchMedia !== 'undefined') {
      const mql = matchMedia(CHAT_HEADER_COMPACT_MEDIA);
      this.compactChatHeader.set(mql.matches);
      const onChange = (ev: MediaQueryListEvent) => this.compactChatHeader.set(ev.matches);
      mql.addEventListener('change', onChange);
      this.chatHeaderCompactMql = mql;
      this.onChatHeaderCompactChange = onChange;
    }

    this.route.paramMap
      .pipe(
        map((pm) => pm.get('conversationId')?.trim() ?? ''),
        distinctUntilChanged(),
        takeUntil(this.destroy$),
      )
      .subscribe((id) => {
        const prev = this.conversationId();
        if (prev && prev !== id) {
          this.flushDraftPersistTimer();
          this.threadCache.put(prev, this.captureThreadState());
          this.draftStorage.save(prev, this.draft());
          this.chatSocket.leaveConversation(prev);
          this.revokeLocalAttachmentBlobUrls();
        }
        this.conversationId.set(id);
        this.loadPipelineSub?.unsubscribe();
        this.loadPipelineSub = null;
        this.historyOlderSub?.unsubscribe();
        this.historyOlderSub = null;
        this.historyNewerSub?.unsubscribe();
        this.historyNewerSub = null;
        this.loadingHistory.set(false);
        this.loadingNewerHistory.set(false);
        this.lastOlderHistoryScrollTriggerAtMs = 0;
        this.olderTopSegmentArmedForNextLoad = true;
        this.olderAutoloadLayoutSuppressFrames = 0;
        if (!id) {
          this.loading.set(false);
          this.messages.set([]);
          this.olderHistoryPageSegments = [];
          this.hasMoreHistory.set(false);
          this.hasMoreNewerHistory.set(false);
          this.revokeLocalAttachmentBlobUrls();
          return;
        }
        this.load();
      });

    const el = this.scrollContainerRef?.nativeElement;
    if (el) {
      el.addEventListener('touchstart', this.swipeBoundTouchStart, { capture: true, passive: true });
      el.addEventListener('touchmove', this.swipeBoundTouchMove, { capture: true, passive: false });
      el.addEventListener('touchend', this.swipeBoundTouchEnd, { capture: true });
      el.addEventListener('touchcancel', this.swipeBoundTouchEnd, { capture: true });
      this.attachBottomPinObserver();
    }

    void this.content?.getScrollElement().then((s) => (this.contentScrollEl = s));

    setTimeout(() => this.resizeDraftHeight(), 0);
  }

  private onSwipeTouchStart(e: TouchEvent): void {
    if (!e.touches.length || this.selectionMode()) return;
    const row = (e.target as HTMLElement).closest?.('.tg-msg-row') as HTMLElement | null;
    if (!row?.dataset?.['messageId']) return;
    this.swipeRow = row;
    this.swipeStartX = e.touches[0].clientX;
    this.swipeStartY = e.touches[0].clientY;
    this.swipeCurrentX = this.swipeStartX;
    this.swipeIsHorizontal = false;
    this.onMessagePointerUp();
  }

  private onSwipeTouchMove(e: TouchEvent): void {
    if (!e.touches.length || !this.swipeRow) return;
    this.swipeCurrentX = e.touches[0].clientX;
    const deltaX = this.swipeCurrentX - this.swipeStartX;
    const deltaY = Math.abs(e.touches[0].clientY - this.swipeStartY);

    if (
      deltaY >= SWIPE_CANCEL_IF_DY_DOMINATES_PX &&
      deltaY > Math.abs(deltaX) * 1.12
    ) {
      this.swipeRow = null;
      this.swipeIsHorizontal = false;
      return;
    }

    // Если пользователь начал скроллить/двигать палец, отменяем long-press,
    // чтобы контекст-оверлей не "залипал" во время обычной прокрутки.
    if (deltaY >= 10 && this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
      this.longPressMessageId = null;
    }

    if (
      !this.swipeIsHorizontal &&
      Math.abs(deltaX) >= SWIPE_HORIZONTAL_MIN &&
      Math.abs(deltaX) > deltaY + 14
    ) {
      this.swipeIsHorizontal = true;
    }
    if (this.swipeIsHorizontal && deltaX < 0) {
      e.preventDefault();
    }
  }

  private onSwipeTouchEnd(e: TouchEvent): void {
    const row = this.swipeRow;
    const touch = e.changedTouches?.[0];
    const endX = touch?.clientX ?? this.swipeCurrentX;
    const endY = touch?.clientY ?? this.swipeStartY;
    const deltaLeft = this.swipeStartX - endX;
    const totalDy = Math.abs(endY - this.swipeStartY);
    const totalDx = Math.abs(endX - this.swipeStartX);
    this.swipeRow = null;
    this.swipeIsHorizontal = false;
    const clearlyHorizontalReply =
      deltaLeft >= SWIPE_REPLY_THRESHOLD &&
      totalDx >= SWIPE_REPLY_THRESHOLD &&
      totalDy <= 48 &&
      totalDx > totalDy * 1.45;
    if (row && clearlyHorizontalReply) {
      const id = row.dataset['messageId'];
      const msg = this.messages().find((m) => m.id === id);
      if (msg) this.setReplyTo(msg);
    }
  }

  onScroll(ev: CustomEvent): void {
    const d = ev.detail as { scrollTop?: number; scrollHeight?: number; clientHeight?: number };
    const scrollTop =
      typeof d.scrollTop === 'number' && Number.isFinite(d.scrollTop)
        ? d.scrollTop
        : (this.contentScrollEl?.scrollTop ?? 0);
    const scrollHeight =
      typeof d.scrollHeight === 'number' && Number.isFinite(d.scrollHeight) && d.scrollHeight > 0
        ? d.scrollHeight
        : (this.contentScrollEl?.scrollHeight ?? 0);
    const clientHeight =
      typeof d.clientHeight === 'number' && Number.isFinite(d.clientHeight) && d.clientHeight > 0
        ? d.clientHeight
        : (this.contentScrollEl?.clientHeight ?? 0);

    const maxTop = Math.max(0, scrollHeight - clientHeight);
    void this.content?.getScrollElement().then((el) => {
      this.contentScrollEl = el;
      if (Math.max(0, el.scrollHeight - el.clientHeight) > 0) {
        this.maybeLoadOlderHistoryFromViewport(el);
      }
    });

    const distanceFromBottom = scrollHeight - scrollTop - clientHeight;
    const nearBottomThreshold = 150;
    const atBottom = distanceFromBottom < 120;
    this.isAtBottom.set(atBottom);
    this.lastScrollBottomMetrics = { top: scrollTop, max: maxTop };

    if (distanceFromBottom < nearBottomThreshold) {
      this.loadNewerMessages();
    }

    // Показываем кнопку "вниз" только если пользователь ушёл от низа
    // дальше чем на ~один экран (условно "выше первой страницы"),
    // а не при лёгком скролле.
    this.showScrollToBottomButton.set(!atBottom && distanceFromBottom > Math.max(240, clientHeight * 0.9));

    // Если пользователь реально оказался внизу (видит последние сообщения),
    // фиксируем read-cursor. Это закрывает кейс "прочитал и ушёл", когда
    // событие авто-пометки при входящих не сработало.
    if (!this.suppressReadSyncFromScroll) {
      if (atBottom) {
        const id = this.conversationId();
        // «У низа» для кнопки — слабее, чем реально «дочитал последний»; читаем только по линии вьюпорта.
        if (id) this.maybeAutoMarkAsRead(id);
      } else if (this.conversationType() !== 'self') {
        this.scheduleReadCursorSyncFromViewport();
      }
    }
  }

  private cancelOlderPrefetch(): void {
    this.prefetchOlderSub?.unsubscribe();
    this.prefetchOlderSub = null;
    this.prefetchedOlderDesc = null;
    this.prefetchOlderBeforeId = null;
  }

  private rebuildOlderHistoryPageSegmentsFromMessages(messages: ChatMessage[]): void {
    if (!messages.length) {
      this.olderHistoryPageSegments = [];
      return;
    }
    const chunks: Set<string>[] = [];
    for (let i = 0; i < messages.length; i += OLDER_HISTORY_PAGE_SIZE) {
      const slice = messages.slice(i, i + OLDER_HISTORY_PAGE_SIZE);
      chunks.push(new Set(slice.map((m) => m.id)));
    }
    this.olderHistoryPageSegments = chunks;
  }

  private prependOlderHistoryPageSegment(messageIds: string[]): void {
    if (!messageIds.length) return;
    this.olderHistoryPageSegments = [new Set(messageIds), ...this.olderHistoryPageSegments];
  }

  private appendMessageIdsToNewestHistoryPageSegment(messageIds: string[]): void {
    if (!messageIds.length) return;
    if (this.olderHistoryPageSegments.length === 0) {
      this.olderHistoryPageSegments = [new Set(messageIds)];
      return;
    }
    const tail = this.olderHistoryPageSegments[this.olderHistoryPageSegments.length - 1]!;
    for (const id of messageIds) {
      tail.add(id);
    }
  }

  private appendIncomingMessageToNewestHistoryPageSegment(messageId: string): void {
    this.appendMessageIdsToNewestHistoryPageSegment([messageId]);
  }

  private pruneOlderHistoryPageSegments(deletedIds: Set<string>): void {
    if (!deletedIds.size || !this.olderHistoryPageSegments.length) return;
    this.olderHistoryPageSegments = this.olderHistoryPageSegments
      .map((set) => {
        const next = new Set(set);
        deletedIds.forEach((id) => next.delete(id));
        return next;
      })
      .filter((s) => s.size > 0);
  }

  /**
   * Строки лежат в `<main#scrollContainer>`; у IonContent `getScrollElement()` иногда не обходится
   * `querySelectorAll` как мы ожидаем — берём корень строк из ViewChild, клип вьюпорта — с scroll-элемента.
   */
  private collectVisibleMessageIdsInScrollEl(scrollViewportEl: HTMLElement): Set<string> {
    const rowRoot = this.scrollContainerRef?.nativeElement ?? scrollViewportEl;
    const sRect = scrollViewportEl.getBoundingClientRect();
    const margin = 6;
    const out = new Set<string>();
    for (const row of Array.from(rowRoot.querySelectorAll<HTMLElement>('.tg-msg-row[data-message-id]'))) {
      const id = row.dataset['messageId'] ?? row.getAttribute('data-message-id');
      if (!id) continue;
      const r = row.getBoundingClientRect();
      if (r.bottom < sRect.top - margin || r.top > sRect.bottom + margin) continue;
      out.add(id);
    }
    return out;
  }

  /**
   * Догрузка только если в области прокрутки видно сообщение из самой верхней «страницы» (segments[0]);
   * повтор — после выхода из этой страницы из вьюпорта (olderTopSegmentArmedForNextLoad).
   */
  private maybeLoadOlderHistoryFromViewport(scrollEl: HTMLElement): void {
    const convoId = this.conversationId();
    if (!convoId || this.loading() || !this.hasMoreHistory() || !this.oldestMessageId) return;
    if (this.olderHistoryPageSegments.length === 0) return;

    if (this.olderAutoloadLayoutSuppressFrames > 0) {
      this.olderAutoloadLayoutSuppressFrames--;
      return;
    }

    const visible = this.collectVisibleMessageIdsInScrollEl(scrollEl);
    if (visible.size === 0) {
      this.olderTopSegmentArmedForNextLoad = true;
      return;
    }

    const topSeg = this.olderHistoryPageSegments[0]!;
    let topSegmentTouchesViewport = false;
    for (const id of topSeg) {
      if (visible.has(id)) {
        topSegmentTouchesViewport = true;
        break;
      }
    }

    if (!topSegmentTouchesViewport) {
      this.olderTopSegmentArmedForNextLoad = true;
      return;
    }

    if (!this.olderTopSegmentArmedForNextLoad) return;

    this.loadOlderMessages();
  }

  /**
   * Первая страница сразу + вторая (если первая полная) в одном заходе — у низа уже ~100 сообщений в DOM,
   * дальше при скролле вверх подмешивается только префетч.
   */
  private tailPayloadWithEagerSecondPage(conversationId: string) {
    type TailPayload = {
      type: 'tail';
      rows: (IncomingChatMessage & { id: string })[];
      hasMoreOlder: boolean;
    };
    return this.chatSocket.listMessages(conversationId, { limit: 50 }).pipe(
      switchMap((rows) => {
        const r = rows ?? [];
        if (r.length < 50) {
          return of<TailPayload>({ type: 'tail', rows: r, hasMoreOlder: false });
        }
        const oldestInFirst = r[r.length - 1]?.id;
        if (!oldestInFirst) {
          return of<TailPayload>({ type: 'tail', rows: r, hasMoreOlder: false });
        }
        return this.chatSocket.listMessages(conversationId, { before: oldestInFirst, limit: 50 }).pipe(
          map((olderRows): TailPayload => {
            const p2 = olderRows ?? [];
            if (!p2.length) {
              return { type: 'tail', rows: r, hasMoreOlder: false };
            }
            const chrono = [...p2.slice().reverse(), ...r.slice().reverse()];
            const mergedRaw = chrono.slice().reverse();
            return { type: 'tail', rows: mergedRaw, hasMoreOlder: p2.length === 50 };
          }),
          catchError(() => of<TailPayload>({ type: 'tail', rows: r, hasMoreOlder: r.length === 50 })),
        );
      }),
      catchError(() => of<TailPayload>({ type: 'tail', rows: [], hasMoreOlder: false })),
    );
  }

  /** Фоновая загрузка следующей страницы «старее», чтобы у верхней границы не ждать сеть. */
  private requestOlderHistoryPrefetch(convoId: string): void {
    if (this.conversationId() !== convoId) return;
    if (!this.hasMoreHistory() || !this.oldestMessageId) {
      this.cancelOlderPrefetch();
      return;
    }
    const beforeId = this.oldestMessageId;
    if (this.prefetchedOlderDesc && this.prefetchOlderBeforeId === beforeId) {
      return;
    }
    this.prefetchOlderSub?.unsubscribe();
    this.prefetchOlderSub = null;
    this.prefetchedOlderDesc = null;
    this.prefetchOlderBeforeId = null;

    this.prefetchOlderSub = this.chatSocket.listMessages(convoId, { before: beforeId, limit: 50 }).subscribe({
      next: (rows) => {
        if (this.conversationId() !== convoId) return;
        if (this.oldestMessageId !== beforeId) return;
        const desc = rows ?? [];
        if (!desc.length) {
          this.prefetchedOlderDesc = null;
          this.prefetchOlderBeforeId = null;
          return;
        }
        this.prefetchedOlderDesc = desc;
        this.prefetchOlderBeforeId = beforeId;
        queueMicrotask(() => this.tryRevealPrefetchedOlderIfViewportNearTop());
      },
      error: () => {
        if (this.conversationId() !== convoId) return;
        this.prefetchedOlderDesc = null;
        this.prefetchOlderBeforeId = null;
      },
      complete: () => {
        this.prefetchOlderSub = null;
      },
    });
  }

  private applyOlderMessagesBatch(
    targetConvo: string,
    olderDesc: (IncomingChatMessage & { id: string })[],
  ): void {
    if (!olderDesc.length) return;
    const olderAsc = olderDesc
      .slice()
      .reverse()
      .map((r) => ({ ...r, reactions: r.reactions ?? [] })) as ChatMessage[];
    this.messages.update((list) => [...olderAsc, ...list]);
    this.prependOlderHistoryPageSegment(olderAsc.map((m) => m.id));
    this.olderAutoloadLayoutSuppressFrames = 3;
    this.oldestMessageId = olderAsc[0].id;
    if (olderDesc.length < 50) {
      this.hasMoreHistory.set(false);
    } else {
      this.hasMoreHistory.set(true);
    }
    this.threadCache.prependOlderMessages(
      targetConvo,
      olderAsc as CachedChatMessage[],
      this.oldestMessageId,
    );
    this.threadCache.patchPagination(targetConvo, {
      hasMoreHistory: olderDesc.length >= 50,
    });
  }

  private scheduleHistoryScrollRestore(
    scrollEl: HTMLElement,
    prevScrollTop: number,
    prevScrollHeight: number,
    anchor: ReturnType<ChatPage['findHistoryScrollAnchor']>,
    resizeObserveEl: HTMLElement,
  ): void {
    void this.appRef.whenStable().then(() => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (!scrollEl.isConnected) return;
          const newScrollHeight = scrollEl.scrollHeight;
          const diff = newScrollHeight - prevScrollHeight;
          scrollEl.scrollTop = prevScrollTop + diff;
          if (anchor) {
            this.nudgeHistoryScrollToAnchor(scrollEl, anchor);
            const ios = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios';
            if (ios) {
              // На iOS ResizeObserver + медиа дают серию микросдвигов scrollTop — без длительного RO.
              requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                  if (!scrollEl.isConnected || !anchor.row.isConnected) return;
                  this.nudgeHistoryScrollToAnchor(scrollEl, anchor);
                });
              });
            } else {
              const ro = new ResizeObserver(() => {
                if (!scrollEl.isConnected) return;
                this.nudgeHistoryScrollToAnchor(scrollEl, anchor);
              });
              ro.observe(resizeObserveEl);
              window.setTimeout(() => ro.disconnect(), 900);
            }
          }
        });
      });
    });
  }

  private findHistoryScrollAnchor(
    scrollEl: HTMLElement,
  ): { row: HTMLElement; offsetInView: number } | null {
    const sRect = scrollEl.getBoundingClientRect();
    const rowRoot = this.scrollContainerRef?.nativeElement ?? scrollEl;
    const rows = rowRoot.querySelectorAll<HTMLElement>('.tg-msg-row');
    for (const row of Array.from(rows)) {
      const r = row.getBoundingClientRect();
      if (r.bottom <= sRect.top + 1) continue;
      if (r.top >= sRect.bottom - 1) break;
      return { row, offsetInView: r.top - sRect.top };
    }
    return null;
  }

  private nudgeHistoryScrollToAnchor(
    scrollEl: HTMLElement,
    anchor: { row: HTMLElement; offsetInView: number },
  ): void {
    if (!anchor.row.isConnected) return;
    const sRect = scrollEl.getBoundingClientRect();
    const r = anchor.row.getBoundingClientRect();
    const delta = anchor.offsetInView - (r.top - sRect.top);
    if (Math.abs(delta) >= 0.5) {
      scrollEl.scrollTop += delta;
    }
  }

  /**
   * Префетч уже лежит в памяти — если вьюпорт у верха, вливаем в список без ожидания следующего ionScroll.
   */
  private tryRevealPrefetchedOlderIfViewportNearTop(): void {
    const convoId = this.conversationId();
    if (!convoId || this.loading() || this.loadingHistory()) return;
    if (!this.prefetchedOlderDesc?.length || this.prefetchOlderBeforeId !== this.oldestMessageId) {
      return;
    }
    void this.content?.getScrollElement().then((scrollEl) => {
      if (!scrollEl.isConnected || this.conversationId() !== convoId) return;
      if (this.loadingHistory()) return;
      const distBottom = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight;
      if (distBottom < 168) {
        return;
      }
      const topSeg = this.olderHistoryPageSegments[0];
      if (topSeg?.size) {
        const visible = this.collectVisibleMessageIdsInScrollEl(scrollEl);
        for (const id of topSeg) {
          if (visible.has(id)) {
            this.olderTopSegmentArmedForNextLoad = true;
            break;
          }
        }
      }
      this.maybeLoadOlderHistoryFromViewport(scrollEl);
    });
  }

  private loadOlderMessages(): void {
    const convoId = this.conversationId();
    if (!convoId || this.loadingHistory() || !this.hasMoreHistory() || !this.oldestMessageId) return;

    const beforeId = this.oldestMessageId;
    const hasBuffered =
      !!this.prefetchedOlderDesc?.length &&
      this.prefetchOlderBeforeId === beforeId;
    if (!hasBuffered) {
      const now = Date.now();
      if (now - this.lastOlderHistoryScrollTriggerAtMs < 160) return;
      this.lastOlderHistoryScrollTriggerAtMs = now;
    }

    this.olderTopSegmentArmedForNextLoad = false;

    this.loadingHistory.set(true);
    const targetConvo = convoId;

    void (async () => {
      const scrollEl = await this.content?.getScrollElement();
      if (!scrollEl || this.conversationId() !== targetConvo) {
        this.loadingHistory.set(false);
        return;
      }
      const prevScrollTop = scrollEl.scrollTop;
      const prevScrollHeight = scrollEl.scrollHeight;
      const anchor = this.findHistoryScrollAnchor(scrollEl);
      const resizeObserveEl =
        scrollEl.firstElementChild instanceof HTMLElement ? scrollEl.firstElementChild : scrollEl;

      const beforeId = this.oldestMessageId;
      if (!beforeId) {
        this.loadingHistory.set(false);
        return;
      }

      const buffered =
        this.prefetchedOlderDesc &&
        this.prefetchOlderBeforeId === beforeId &&
        this.prefetchedOlderDesc.length > 0;

      if (buffered) {
        const olderDesc = this.prefetchedOlderDesc!;
        this.cancelOlderPrefetch();
        this.applyOlderMessagesBatch(targetConvo, olderDesc);
        this.loadingHistory.set(false);
        this.scheduleHistoryScrollRestore(scrollEl, prevScrollTop, prevScrollHeight, anchor, resizeObserveEl);
        this.requestOlderHistoryPrefetch(targetConvo);
        return;
      }

      this.historyOlderSub?.unsubscribe();
      this.historyOlderSub = this.chatSocket.listMessages(convoId, { before: beforeId, limit: 50 }).subscribe({
        next: (rows) => {
          if (this.conversationId() !== targetConvo) return;
          const olderDesc = rows ?? [];
          if (!olderDesc.length) {
            this.hasMoreHistory.set(false);
            this.threadCache.patchPagination(targetConvo, { hasMoreHistory: false });
            return;
          }
          this.applyOlderMessagesBatch(targetConvo, olderDesc);
        },
        error: () => {
          if (this.conversationId() === targetConvo) {
            this.loadingHistory.set(false);
          }
        },
        complete: () => {
          this.loadingHistory.set(false);
          if (this.conversationId() !== targetConvo || !scrollEl.isConnected) return;
          this.scheduleHistoryScrollRestore(scrollEl, prevScrollTop, prevScrollHeight, anchor, resizeObserveEl);
          this.requestOlderHistoryPrefetch(targetConvo);
        },
      });
    })();
  }

  private loadNewerMessages(): void {
    const convoId = this.conversationId();
    if (!convoId || this.loadingNewerHistory() || !this.hasMoreNewerHistory() || !this.newestMessageId) return;

    this.loadingNewerHistory.set(true);

    const targetConvo = convoId;
    this.historyNewerSub?.unsubscribe();
    this.historyNewerSub = this.chatSocket.listMessagesAfter(convoId, { after: this.newestMessageId, limit: 50 }).subscribe({
      next: (rows: ChatMessage[]) => {
        if (this.conversationId() !== targetConvo) return;
        const newerAsc = (rows ?? []).map((r) => ({
          ...r,
          reactions: r.reactions ?? [],
        })) as ChatMessage[];
        if (!newerAsc.length) {
          this.hasMoreNewerHistory.set(false);
          this.threadCache.patchPagination(targetConvo, { hasMoreNewerHistory: false });
          return;
        }
        this.messages.update((list) => [...list, ...newerAsc]);
        this.appendMessageIdsToNewestHistoryPageSegment(newerAsc.map((m) => m.id));
        this.newestMessageId = newerAsc[newerAsc.length - 1].id;
        if (newerAsc.length < 50) this.hasMoreNewerHistory.set(false);
        this.threadCache.appendNewerMessages(
          targetConvo,
          newerAsc as CachedChatMessage[],
          this.newestMessageId,
        );
        this.threadCache.patchPagination(targetConvo, {
          hasMoreNewerHistory: newerAsc.length >= 50,
        });
      },
      error: () => {
        // при ошибке просто перестаём пытаться догружать
      },
      complete: () => {
        if (this.conversationId() !== targetConvo) return;
        this.loadingNewerHistory.set(false);
      },
    });
  }

  private isNearBottom(threshold = 120): boolean {
    const scrollEl = (this.content as any)?._scrollEl as HTMLElement | undefined;
    if (!scrollEl) return true;
    return scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight < threshold;
  }

  onScrollToBottomClick(): void {
    void this.scrollToBottom(220);
  }

  /** Из шаблона: превью в сообщении получило размеры — поджать низ, если уже стояли у низа. */
  onChatMediaLayoutChanged(): void {
    requestAnimationFrame(() => this.tryPinScrollToBottomAfterContentResize());
  }

  toggleSearch(): void {
    const next = !this.searchOpen();
    this.searchOpen.set(next);
    if (next) {
      // Дадим Angular отрендерить панель поиска, затем сфокусируем input.
      setTimeout(() => {
        const el = document.querySelector<HTMLInputElement>('.tg-search-input');
        el?.focus();
      }, 0);
    }
    if (!next) {
      this.searchQuery.set('');
      this.searchResults.set([]);
      this.searchLoading.set(false);
      this.highlightedMessageId.set(null);
      if (this.searchDebounceTimer) {
        clearTimeout(this.searchDebounceTimer);
        this.searchDebounceTimer = null;
      }
    }
  }

  onSearchInput(value: string): void {
    this.searchQuery.set(value);
    const q = value.trim();
    if (this.searchDebounceTimer) {
      clearTimeout(this.searchDebounceTimer);
      this.searchDebounceTimer = null;
    }
    if (!q) {
      this.searchResults.set([]);
      this.searchLoading.set(false);
      return;
    }
    const convoId = this.conversationId();
    if (!convoId) return;
    this.searchDebounceTimer = setTimeout(() => {
      this.searchLoading.set(true);
      this.chatSocket.searchMessages(convoId, q, 20).subscribe({
        next: (rows) => this.searchResults.set(rows ?? []),
        error: () => this.searchResults.set([]),
        complete: () => this.searchLoading.set(false),
      });
    }, 300);
  }

  /** Если пользователь кликнул в инпут поиска, но текст не менял,
   *  то событие `(input)` может не сработать. Здесь догружаем результаты. */
  onSearchFocus(): void {
    const q = this.searchQuery().trim();
    if (!q) return;
    if (this.searchLoading()) return;
    if (this.searchResults().length) return;

    const convoId = this.conversationId();
    if (!convoId) return;

    if (this.searchDebounceTimer) {
      clearTimeout(this.searchDebounceTimer);
      this.searchDebounceTimer = null;
    }

    this.searchLoading.set(true);
    this.chatSocket.searchMessages(convoId, q, 20).subscribe({
      next: (rows) => this.searchResults.set(rows ?? []),
      error: () => this.searchResults.set([]),
      complete: () => this.searchLoading.set(false),
    });
  }

  jumpToSearchResult(result: SearchResult): void {
    const convoId = this.conversationId();
    if (!convoId) return;
    this.searchOpen.set(false);
    this.searchLoading.set(false);
    this.searchResults.set([]);
    if (this.searchDebounceTimer) {
      clearTimeout(this.searchDebounceTimer);
      this.searchDebounceTimer = null;
    }

    this.chatSocket
      .getMessagesAround(convoId, result.id, { before: 25, after: 25 })
      .subscribe({
        next: (res) => this.applyMessagesWindowAroundAnchor(res),
        error: () => {},
      });
  }

  /**
   * Единый путь: окно сообщений вокруг якоря (поиск, deep link ?messageId=).
   * После успешного входа по URL убираем query, чтобы обычный reload()/повторный заход шли к хвосту.
   */
  private applyMessagesWindowAroundAnchor(
    res: { before: IncomingChatMessage[]; anchor: IncomingChatMessage; after: IncomingChatMessage[] },
    options?: { stripMessageIdFromUrl?: boolean },
  ): void {
    const convoId = this.conversationId();
    const list: ChatMessage[] = [...res.before, res.anchor, ...res.after].map((m) => ({
      ...m,
      reactions: m.reactions ?? [],
    })) as ChatMessage[];
    this.messages.set(list);
    this.rebuildOlderHistoryPageSegmentsFromMessages(list);
    this.oldestMessageId = list.length ? list[0].id : null;
    this.newestMessageId = list.length ? list[list.length - 1].id : null;
    this.hasMoreHistory.set(res.before.length === 25);
    this.hasMoreNewerHistory.set(res.after.length === 25);
    if (convoId) this.threadCache.put(convoId, this.captureThreadState());
    if (convoId) this.requestOlderHistoryPrefetch(convoId);
    this.highlightedMessageId.set(res.anchor.id);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        this.scrollToMessageCentered(res.anchor.id);
        setTimeout(() => {
          if (this.highlightedMessageId() === res.anchor.id) {
            this.highlightedMessageId.set(null);
          }
        }, 2000);
      });
    });
    if (options?.stripMessageIdFromUrl) {
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { messageId: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
  }

  /** Подскроллить к сообщению. Если меню открыто вверх (openUp), оставляем сверху место под меню. */
  private scrollToMessage(messageId: string, openUp = false): void {
    const container = this.scrollContainerRef?.nativeElement;
    if (!container) return;
    const el = container.querySelector<HTMLElement>(`.tg-msg-row[data-message-id="${messageId}"]`);
    if (!el) return;
    const offsetTop = el.offsetTop;
    const containerRect = container.getBoundingClientRect();
    const paddingFromViewport = openUp ? 240 : 80;
    const padding = Math.max(paddingFromViewport - containerRect.top, 40);
    container.scrollTo({ top: Math.max(offsetTop - padding, 0), behavior: 'smooth' });
  }

  /** Прокрутка так, чтобы выбранное сообщение было по центру видимой области. */
  private scrollToMessageCentered(messageId: string): void {
    const container = this.scrollContainerRef?.nativeElement;
    if (!container) return;

    // Реальный scroll-элемент Ionic (а не вложенный <main>).
    const scrollEl = this.contentScrollEl ?? container;
    const el = container.querySelector<HTMLElement>(`.tg-msg-row[data-message-id="${messageId}"]`);
    if (!el) return;

    const containerRect = scrollEl.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();

    // Считаем целевой scrollTop относительно текущего положения.
    const targetTop =
      scrollEl.scrollTop + (elRect.top - containerRect.top) - (scrollEl.clientHeight - elRect.height) / 2;

    const maxScrollTop = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
    const clampedTop = Math.min(maxScrollTop, Math.max(0, targetTop));

    // Первичный автоскролл без плавности — так надёжнее выставить final scrollTop.
    scrollEl.scrollTo({ top: clampedTop, behavior: 'auto' });
  }

  /**
   * Автоскролл — duration 0: анимация по «старой» высоте + поздняя подгрузка картинок оставляют низ за кадром.
   * Плавно только по кнопке «вниз».
   */
  private async scrollToBottom(durationMs = 0): Promise<void> {
    if (!this.content) return;
    await this.content.scrollToBottom(durationMs);
    void this.refreshScrollBottomPinMetrics();
  }

  private refreshScrollBottomPinMetrics(): void {
    void this.content?.getScrollElement().then((el) => {
      this.contentScrollEl = el;
      const max = Math.max(0, el.scrollHeight - el.clientHeight);
      this.lastScrollBottomMetrics = { top: el.scrollTop, max };
    });
  }

  private tryPinScrollToBottomAfterContentResize(): void {
    const ios = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios';
    if (ios && Date.now() < this.chatScrollLayoutCooldownUntilMs) {
      return;
    }
    void this.content?.getScrollElement().then((el) => {
      this.contentScrollEl = el;
      const max = Math.max(0, el.scrollHeight - el.clientHeight);
      const pin = this.lastScrollBottomMetrics;
      if (pin != null && pin.top >= pin.max - 12) {
        el.scrollTop = max;
      }
      this.lastScrollBottomMetrics = { top: el.scrollTop, max };
    });
  }

  private attachBottomPinObserver(): void {
    this.detachBottomPinObserver();
    const host = this.scrollContainerRef?.nativeElement;
    if (!host || typeof ResizeObserver === 'undefined') return;
    const pinDebounceMs =
      Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios' ? 110 : 40;
    const obs = new ResizeObserver(() => {
      if (this.bottomPinDebounceTimer) clearTimeout(this.bottomPinDebounceTimer);
      this.bottomPinDebounceTimer = setTimeout(() => {
        this.bottomPinDebounceTimer = null;
        this.tryPinScrollToBottomAfterContentResize();
      }, pinDebounceMs);
    });
    obs.observe(host);
    this.bottomPinResizeObserver = obs;
  }

  private detachBottomPinObserver(): void {
    if (this.bottomPinDebounceTimer) {
      clearTimeout(this.bottomPinDebounceTimer);
      this.bottomPinDebounceTimer = null;
    }
    this.bottomPinResizeObserver?.disconnect();
    this.bottomPinResizeObserver = null;
  }

  ngOnDestroy(): void {
    this.cancelOlderPrefetch();
    if (this.chatHeaderCompactMql && this.onChatHeaderCompactChange) {
      this.chatHeaderCompactMql.removeEventListener('change', this.onChatHeaderCompactChange);
      this.chatHeaderCompactMql = null;
      this.onChatHeaderCompactChange = null;
    }
    this.flushDraftPersistTimer();
    const curId = this.conversationId();
    if (curId) {
      this.threadCache.put(curId, this.captureThreadState());
      this.draftStorage.save(curId, this.draft());
    }
    const el = this.scrollContainerRef?.nativeElement;
    if (el) {
      el.removeEventListener('touchstart', this.swipeBoundTouchStart, { capture: true });
      el.removeEventListener('touchmove', this.swipeBoundTouchMove, { capture: true });
      el.removeEventListener('touchend', this.swipeBoundTouchEnd, { capture: true });
      el.removeEventListener('touchcancel', this.swipeBoundTouchEnd, { capture: true });
    }
    const id = this.conversationId();
    if (id) {
      if (this.readCursorScrollTimer) {
        clearTimeout(this.readCursorScrollTimer);
        this.readCursorScrollTimer = null;
      }
      if (this.programmaticScrollSuppressTimer) {
        clearTimeout(this.programmaticScrollSuppressTimer);
        this.programmaticScrollSuppressTimer = null;
      }
      // Только то, что реально попало в зону чтения по вьюпорту (без «слабого» isNearBottom).
      if (this.messages().length) {
        const lastSeq = Number(this.messages()[this.messages().length - 1]?.seq ?? 0);
        const fromViewport = this.computeMaxReadSeqFromViewport();
        const readSeq = Math.min(fromViewport, lastSeq);
        if (Number.isFinite(readSeq) && readSeq > 0) {
          this.chatSocket.markAsRead(id, readSeq).subscribe({ error: () => {} });
        }
      }
      this.chatSocket.leaveConversation(id);
    }
    this.detachBottomPinObserver();
    if (this.attachmentWarmDebounce != null) {
      clearTimeout(this.attachmentWarmDebounce);
      this.attachmentWarmDebounce = null;
    }
    this.revokeLocalAttachmentBlobUrls();
    this.mediaUrlSafeCache.clear();
    this.stopVoicePlayback();
    this.loadPipelineSub?.unsubscribe();
    this.loadPipelineSub = null;
    this.historyOlderSub?.unsubscribe();
    this.historyOlderSub = null;
    this.historyNewerSub?.unsubscribe();
    this.historyNewerSub = null;
    this.destroy$.next();
    this.destroy$.complete();
  }

  private captureThreadState(): Omit<CachedChatThreadState, 'cachedAt'> {
    return {
      messages: this.messages().map((m) => ({ ...m })),
      oldestMessageId: this.oldestMessageId,
      newestMessageId: this.newestMessageId,
      hasMoreHistory: this.hasMoreHistory(),
      hasMoreNewerHistory: this.hasMoreNewerHistory(),
      conversationType: this.conversationType(),
      groupName: this.groupName(),
      groupId: this.groupId(),
      groupAvatarUrl: this.groupAvatarUrl(),
      groupMyRole: this.groupMyRole(),
      directCannotSend: this.directCannotSend(),
      directBlockStatus: this.directBlockStatus(),
      friendshipWithPartner: this.friendshipWithPartner(),
      participantsMapEntries: [...this.participantsMap().entries()],
      participantsWithReadAtEntries: [...this.participantsWithReadAt().entries()],
      friendIds: [...this.friendIds()],
      draft: this.draft(),
      replyToMessage: this.replyToMessage() ? { ...this.replyToMessage()! } : null,
      pinnedMessage: this.pinnedMessage(),
    };
  }

  private applyThreadCache(state: CachedChatThreadState): void {
    this.messages.set(state.messages as ChatMessage[]);
    this.rebuildOlderHistoryPageSegmentsFromMessages(state.messages as ChatMessage[]);
    this.oldestMessageId = state.oldestMessageId;
    this.newestMessageId = state.newestMessageId;
    this.hasMoreHistory.set(state.hasMoreHistory);
    this.hasMoreNewerHistory.set(state.hasMoreNewerHistory);
    this.conversationType.set(state.conversationType);
    this.groupName.set(state.groupName);
    this.groupId.set(state.groupId);
    this.groupAvatarUrl.set(state.groupAvatarUrl);
    this.groupMyRole.set(state.groupMyRole);
    this.directCannotSend.set(state.directCannotSend);
    this.directBlockStatus.set(state.directBlockStatus);
    this.friendshipWithPartner.set(state.friendshipWithPartner);
    this.participantsMap.set(new Map(state.participantsMapEntries));
    this.participantsWithReadAt.set(new Map(state.participantsWithReadAtEntries));
    this.friendIds.set(new Set(state.friendIds));
    this.draft.set(state.draft);
    this.replyToMessage.set(state.replyToMessage as ChatMessage | null);
    this.pinnedMessage.set(state.pinnedMessage ?? null);

    const cid = this.conversationId();
    if (cid) {
      this.draftStorage.save(cid, state.draft);
    }

    const me = this.currentUserId();
    if (cid && me) {
      const mySeq = this.participantsWithReadAt().get(me);
      if (mySeq != null && Number.isFinite(mySeq)) {
        const prevP = this.pendingMarkReadSeqByConvId.get(cid) ?? 0;
        this.pendingMarkReadSeqByConvId.set(cid, Math.max(prevP, mySeq));
      }
    }
  }

  /** Данные диалога с сервера (тип, участники, read cursоры). */
  private applyConversationPayload(c: Record<string, unknown> | null | undefined): void {
    if (!c) {
      this.conversationType.set('direct');
      this.groupName.set(null);
      this.groupId.set(null);
      this.groupAvatarUrl.set(null);
      this.groupMyRole.set(null);
      this.directCannotSend.set(false);
      this.directBlockStatus.set(null);
      this.friendshipWithPartner.set(null);
      this.participantsMap.set(new Map());
      this.participantsWithReadAt.set(new Map());
      this.friendIds.set(new Set());
      this.pinnedMessage.set(null);
      return;
    }
    const ctype = c['type'];
    this.conversationType.set(ctype === 'group' ? 'group' : ctype === 'self' ? 'self' : 'direct');
    const dcs = c['directCannotSend'];
    this.directCannotSend.set(
      ctype === 'direct' && (dcs === true || dcs === 'true'),
    );
    const dbs = parseDirectBlockStatus(c['directBlockStatus']);
    this.directBlockStatus.set(ctype === 'direct' ? (dbs ?? 'none') : null);
    this.friendshipWithPartner.set(
      ctype === 'direct' ? parseFriendshipRelation(c['friendshipWithPartner']) : null,
    );
    if (ctype === 'group') {
      const g = c['group'] as { name?: string; id?: string; avatarUrl?: string | null; myRole?: string } | null;
      this.groupName.set(g?.name ?? null);
      this.groupId.set(g?.id ?? null);
      this.groupAvatarUrl.set(g?.avatarUrl ?? null);
      const role = g?.myRole;
      this.groupMyRole.set(role === 'admin' || role === 'member' ? role : null);
    } else {
      this.groupName.set(null);
      this.groupId.set(null);
      this.groupAvatarUrl.set(null);
      this.groupMyRole.set(null);
    }
    const map = new Map<string, ChatParticipantInfo>();
    const readAtMap = new Map<string, number | null>();
    const parts = c['participants'] as
      | Array<{
          userId?: string;
          lastReadSeq?: unknown;
          user?: {
            displayName?: string;
            username?: string | null;
            avatarUrl?: string | null;
            lastSeenAt?: string | null;
          };
        }>
      | undefined;
    for (const p of parts ?? []) {
      const u = p?.user;
      if (p?.userId) {
        const lr = p?.lastReadSeq as unknown;
        readAtMap.set(p.userId, lr != null ? Number(lr) : null);
        if (u) {
          const ls = u.lastSeenAt;
          map.set(p.userId, {
            displayName: u.displayName ?? p.userId,
            username: u.username ?? null,
            avatarUrl: u.avatarUrl ?? null,
            lastSeenAt: typeof ls === 'string' ? ls : null,
          });
        }
      }
    }
    this.participantsMap.set(map);
    this.participantsWithReadAt.set(readAtMap);
    const cid = this.conversationId();
    const me = this.currentUserId();
    if (cid && me) {
      const mySeq = readAtMap.get(me);
      if (mySeq != null && Number.isFinite(mySeq)) {
        const prevP = this.pendingMarkReadSeqByConvId.get(cid) ?? 0;
        this.pendingMarkReadSeqByConvId.set(cid, Math.max(prevP, mySeq));
      }
    }
    if (ctype === 'direct') {
      this.api.listFriends().subscribe({
        next: (friends) => this.friendIds.set(new Set((friends ?? []).map((f) => f.id))),
      });
    } else {
      this.friendIds.set(new Set());
    }

    const pinRaw = c['pinnedMessage'] as Record<string, unknown> | null | undefined;
    if (
      pinRaw &&
      typeof pinRaw['id'] === 'string' &&
      typeof pinRaw['senderId'] === 'string' &&
      typeof pinRaw['content'] === 'string'
    ) {
      const seq = Number(pinRaw['seq']);
      this.pinnedMessage.set({
        id: pinRaw['id'],
        content: pinRaw['content'],
        senderId: pinRaw['senderId'],
        seq: Number.isFinite(seq) ? seq : 0,
      });
    } else {
      this.pinnedMessage.set(null);
    }
  }

  /** Обновить метаданные диалога (блокировка и т.д.) после разблокировки и т.п. */
  private refreshConversationMeta(): void {
    const id = this.conversationId();
    if (!id) return;
    this.chatSocket.getConversation(id).subscribe({
      next: (convo) => {
        this.applyConversationPayload((convo as Record<string, unknown> | null | undefined) ?? null);
      },
      error: () => {},
    });
  }

  unblockDirectChatPartner(): void {
    const partnerId = this.chatPartnerId();
    if (!partnerId) return;
    this.api.unblockUser(partnerId).subscribe({
      next: async () => {
        this.convListRefresh.invalidate();
        const t = await this.toastCtrl.create({
          message: 'Пользователь разблокирован',
          duration: 2000,
          color: 'success',
        });
        await t.present();
      },
      error: async () => {
        const t = await this.toastCtrl.create({
          message: 'Не удалось разблокировать',
          duration: 2500,
          color: 'danger',
        });
        await t.present();
      },
    });
  }

  /**
   * Максимальный seq сообщений, чей нижний край уже прошёл линию «прочитано»
   * (нижняя граница видимой области с отступом).
   */
  private computeMaxReadSeqFromViewport(): number {
    const scrollEl =
      this.contentScrollEl ?? ((this.content as unknown as { _scrollEl?: HTMLElement })?._scrollEl ?? null);
    const container = this.scrollContainerRef?.nativeElement;
    if (!scrollEl || !container) return 0;

    const scrollRect = scrollEl.getBoundingClientRect();
    const readLineY = scrollRect.bottom - this.readViewportMarginPx;
    let maxSeq = 0;
    for (const m of this.messages()) {
      const el = container.querySelector<HTMLElement>(`.tg-msg-row[data-message-id="${m.id}"]`);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.bottom <= readLineY) maxSeq = Math.max(maxSeq, m.seq);
    }
    return maxSeq;
  }

  private scheduleReadCursorSyncFromViewport(): void {
    if (this.conversationType() === 'self') return;
    if (this.readCursorScrollTimer) clearTimeout(this.readCursorScrollTimer);
    this.readCursorScrollTimer = setTimeout(() => {
      this.readCursorScrollTimer = null;
      this.syncReadCursorWithViewport();
    }, 200);
  }

  /**
   * После входа в чат с непрочитанными: лейаут и снятие suppress идут асинхронно.
   * Один проход по видимой области — если пузыри уже за линией чтения, обновляем курсор без лишнего скролла.
   */
  private scheduleVisibleReadSyncAfterUnreadLanding(): void {
    const expectedConvId = this.conversationId();
    if (!expectedConvId || this.conversationType() === 'self') return;
    setTimeout(() => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => this.tryApplyVisibleReadAfterUnreadLanding(expectedConvId));
      });
    }, 720);
  }

  private tryApplyVisibleReadAfterUnreadLanding(expectedConvId: string): void {
    if (!expectedConvId || this.conversationId() !== expectedConvId) return;
    if (this.conversationType() === 'self') return;
    if (this.unreadEntryLandingScrollTop === null) return;

    const cur = this.currentUserId();
    if (!cur) return;

    const seq = this.computeMaxReadSeqFromViewport();
    if (!Number.isFinite(seq) || seq <= 0) return;

    const prev = this.participantsWithReadAt().get(cur);
    if (prev != null && seq <= prev) return;

    this.unreadEntryLandingScrollTop = null;
    this.markReadSeq(expectedConvId, seq);
  }

  private beginProgrammaticScrollSuppress(): void {
    if (this.programmaticScrollSuppressTimer) {
      clearTimeout(this.programmaticScrollSuppressTimer);
      this.programmaticScrollSuppressTimer = null;
    }
    this.suppressReadSyncFromScroll = true;
  }

  /** Снимаем подавление после анимации/лейаута IonContent, чтобы не «прочитать» чат при входе. */
  private endProgrammaticScrollSuppressSoon(ms = 650): void {
    if (this.programmaticScrollSuppressTimer) {
      clearTimeout(this.programmaticScrollSuppressTimer);
    }
    this.programmaticScrollSuppressTimer = setTimeout(() => {
      this.programmaticScrollSuppressTimer = null;
      this.suppressReadSyncFromScroll = false;
    }, ms);
  }

  /** Отправляет на сервер read-cursor по текущей видимой области (только вперёд). */
  private syncReadCursorWithViewport(): void {
    const id = this.conversationId();
    if (!id || this.conversationType() === 'self') return;
    const scrollEl =
      this.contentScrollEl ?? ((this.content as unknown as { _scrollEl?: HTMLElement })?._scrollEl ?? null);
    // Не двигаем курсор с «якоря» первого кадра после входа с непрочитанными,
    // пока пользователь заметно не сдвинул скролл — иначе лёгкий скролл (10–15px)
    // не обновляет прочитанное, хотя новые сообщения уже в зоне видимости.
    const landing = this.unreadEntryLandingScrollTop;
    if (
      scrollEl &&
      landing != null &&
      Math.abs(scrollEl.scrollTop - landing) < 8
    ) {
      return;
    }
    const seq = this.computeMaxReadSeqFromViewport();
    if (!Number.isFinite(seq) || seq <= 0) return;
    this.markReadSeq(id, seq);
  }

  /**
   * Первый заход: при непрочитанных входящих — нижний край последнего прочитанного у низа экрана,
   * новые остаются ниже; иначе — как раньше, в самый низ.
   */
  private applyInitialScrollAfterLoad(): void {
    void this.content?.getScrollElement().then((scrollEl) => {
      this.contentScrollEl = scrollEl;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          this.beginProgrammaticScrollSuppress();
          try {
            const id = this.conversationId();
            const cur = this.currentUserId();
            const list = this.messages();
            this.unreadEntryLandingScrollTop = null;
            if (!list.length || !id) return;

            if (this.conversationType() === 'self') {
              void this.scrollToBottom();
              const last = list[list.length - 1];
              if (last) this.markReadSeq(id, last.seq);
              return;
            }

            // Без id текущего пользователя нельзя отличить входящие; избегаем ложного «есть непрочитанные».
            if (!cur) {
              void this.scrollToBottom();
              return;
            }

            const myRead = this.participantsWithReadAt().get(cur);
            const readBound = myRead ?? 0;
            const hasUnreadIncoming = list.some((m) => m.senderId !== cur && m.seq > readBound);

            if (!hasUnreadIncoming) {
              void this.scrollToBottom();
              const last = list[list.length - 1];
              if (last) this.markReadSeq(id, last.seq);
              return;
            }

            let anchor: ChatMessage | undefined;
            for (const m of list) {
              if (m.seq <= readBound) anchor = m;
            }

            if (!anchor) {
              scrollEl.scrollTop = 0;
              this.unreadEntryLandingScrollTop = scrollEl.scrollTop;
              this.isAtBottom.set(false);
              this.showScrollToBottomButton.set(true);
              this.scheduleVisibleReadSyncAfterUnreadLanding();
              return;
            }

            this.scrollAnchorBottomNearViewportBottom(anchor.id, scrollEl);
            this.unreadEntryLandingScrollTop = scrollEl.scrollTop;
            this.isAtBottom.set(false);
            this.showScrollToBottomButton.set(true);
            // После стабилизации лейаута: если видимая область уже пересекла линию чтения — обновить курсор.
            this.scheduleVisibleReadSyncAfterUnreadLanding();
          } finally {
            if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios') {
              this.chatScrollLayoutCooldownUntilMs = Date.now() + 520;
            }
            this.endProgrammaticScrollSuppressSoon();
          }
        });
      });
    });
  }

  /** Подгоняет нижний край пузыря к «линии чтения» у низа экрана. */
  private scrollAnchorBottomNearViewportBottom(messageId: string, scrollEl: HTMLElement): void {
    const container = this.scrollContainerRef?.nativeElement;
    if (!container) return;
    const el = container.querySelector<HTMLElement>(`.tg-msg-row[data-message-id="${messageId}"]`);
    if (!el) return;
    // Та же линия, что в computeMaxReadSeqFromViewport — иначе пузырь уже «по правилам прочитан»,
    // а курсор не двигается, пока пользователь чуть не проскроллит.
    const padding = this.readViewportMarginPx;
    const scrollRect = scrollEl.getBoundingClientRect();
    const readLine = scrollRect.bottom - padding;
    const elRect = el.getBoundingClientRect();
    const adjustment = readLine - elRect.bottom;
    const maxTop = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
    const next = Math.min(maxTop, Math.max(0, scrollEl.scrollTop + adjustment));
    scrollEl.scrollTo({ top: next, behavior: 'auto' });
  }

  private markReadSeq(conversationId: string, seq: number): void {
    const cur = this.currentUserId();
    if (!cur || !Number.isFinite(seq) || seq <= 0) return;
    const prev = this.participantsWithReadAt().get(cur);
    if (prev != null && seq <= prev) return;

    const pending = this.pendingMarkReadSeqByConvId.get(conversationId) ?? 0;
    if (seq <= pending) return;
    this.pendingMarkReadSeqByConvId.set(conversationId, seq);

    this.chatSocket.markAsRead(conversationId, seq).subscribe({
      next: (r) => {
        this.pendingMarkReadSeqByConvId.set(conversationId, r.lastReadSeq);
        this.participantsWithReadAt.update((m) => {
          const nextMap = new Map(m);
          nextMap.set(cur, r.lastReadSeq);
          return nextMap;
        });
      },
      error: () => {
        this.pendingMarkReadSeqByConvId.set(conversationId, prev ?? 0);
      },
    });
  }

  load() {
    const id = this.conversationId();
    if (!id) return;
    const targetConversationId = id;
    const anchorMessageId = this.route.snapshot.queryParamMap.get('messageId')?.trim() ?? '';
    const useDeepLinkAnchor = !!anchorMessageId;

    this.loadPipelineSub?.unsubscribe();
    this.loadPipelineSub = null;
    this.historyOlderSub?.unsubscribe();
    this.historyOlderSub = null;
    this.historyNewerSub?.unsubscribe();
    this.historyNewerSub = null;
    this.cancelOlderPrefetch();
    this.olderHistoryPageSegments = [];
    this.olderTopSegmentArmedForNextLoad = true;
    this.olderAutoloadLayoutSuppressFrames = 0;
    this.lastOlderHistoryScrollTriggerAtMs = 0;

    this.unreadEntryLandingScrollTop = null;
    this.chatSocket.joinConversation(id);

    const cached = useDeepLinkAnchor ? undefined : this.threadCache.get(id);
    const restoredFromCache = !!cached;
    if (restoredFromCache && cached) {
      this.applyThreadCache(cached);
      this.loading.set(false);
      setTimeout(() => {
        this.applyInitialScrollAfterLoad();
        this.requestOlderHistoryPrefetch(id);
      }, 0);
    } else {
      this.applyConversationPayload(null);
      this.messages.set([]);
      this.olderHistoryPageSegments = [];
      this.oldestMessageId = null;
      this.newestMessageId = null;
      this.hasMoreHistory.set(true);
      this.hasMoreNewerHistory.set(false);
      this.loading.set(true);
      this.draft.set(this.draftStorage.load(id));
      setTimeout(() => this.resizeDraftHeight(), 0);
    }

    let openedAroundAnchor = false;

    type LoadMessagesPayload =
      | { type: 'around'; res: { before: IncomingChatMessage[]; anchor: IncomingChatMessage; after: IncomingChatMessage[] } }
      | {
          type: 'tail';
          rows: (IncomingChatMessage & { id: string })[];
          hasMoreOlder: boolean;
        };

    this.loadPipelineSub = forkJoin({
      convo: this.chatSocket.getConversation(id).pipe(catchError(() => of(null))),
      me: this.api.getMeForChatLoad().pipe(catchError(() => of(null))),
      draftRemote: this.api.getConversationDraft(id).pipe(catchError(() => of(null))),
    })
      .pipe(
        tap(({ me, draftRemote }) => {
          if (this.conversationId() !== targetConversationId) return;
          if (me?.id) this.currentUserId.set(me.id);
          if (
            !restoredFromCache &&
            draftRemote?.text != null &&
            draftRemote.text.trim().length > 0
          ) {
            this.draft.set(draftRemote.text);
            this.draftStorage.save(id, draftRemote.text);
            setTimeout(() => this.resizeDraftHeight(), 0);
          }
        }),
        switchMap(({ convo }) => {
          if (this.conversationId() !== targetConversationId) {
            return of<LoadMessagesPayload>({ type: 'tail', rows: [], hasMoreOlder: false });
          }
          if (convo != null) {
            this.applyConversationPayload((convo as Record<string, unknown> | null | undefined) ?? null);
          } else if (!restoredFromCache) {
            this.applyConversationPayload(null);
          }
          if (anchorMessageId) {
            return this.chatSocket.getMessagesAround(id, anchorMessageId, { before: 25, after: 25 }).pipe(
              map((res) => ({ type: 'around' as const, res })),
              catchError(() => this.tailPayloadWithEagerSecondPage(id)),
            );
          }
          return this.tailPayloadWithEagerSecondPage(id);
        }),
      )
      .subscribe({
        next: (payload) => {
          if (this.conversationId() !== targetConversationId) return;
          if (payload.type === 'around') {
            openedAroundAnchor = true;
            this.applyMessagesWindowAroundAnchor(payload.res, { stripMessageIdFromUrl: true });
            return;
          }
          const raw = payload.rows ?? [];
          if (raw.length === 0 && restoredFromCache) {
            this.threadCache.put(id, this.captureThreadState());
            return;
          }
          const list = raw
            .slice()
            .reverse()
            .map((r) => ({ ...r, reactions: r.reactions ?? [] })) as ChatMessage[];
          this.messages.set(list);
          this.rebuildOlderHistoryPageSegmentsFromMessages(list);
          this.oldestMessageId = list.length ? list[0].id : null;
          this.newestMessageId = list.length ? list[list.length - 1].id : null;
          this.hasMoreHistory.set(payload.hasMoreOlder);
          this.hasMoreNewerHistory.set(false);
          this.threadCache.put(id, this.captureThreadState());
        },
        error: () => {
          if (this.conversationId() !== targetConversationId) return;
          if (!restoredFromCache) {
            this.messages.set([]);
            this.olderHistoryPageSegments = [];
            this.hasMoreHistory.set(false);
            this.hasMoreNewerHistory.set(false);
          }
          this.loading.set(false);
        },
        complete: () => {
          if (this.conversationId() !== targetConversationId) return;
          this.loading.set(false);
          if (!restoredFromCache && !openedAroundAnchor) {
            setTimeout(() => this.applyInitialScrollAfterLoad(), 0);
          }
          this.requestOlderHistoryPrefetch(targetConversationId);
        },
      });
  }

  isMyMessage(m: ChatMessage): boolean {
    return m.senderId === this.currentUserId();
  }

  /** Сообщение прочитано, если хотя бы один получатель дочитал до него (lastReadAt >= createdAt). */
  isMessageRead(m: ChatMessage): boolean {
    if (!this.isMyMessage(m)) return false;
    const type = this.conversationType();
    if (type === 'self') return true; // В избранном все сообщения считаются прочитанными

    const cur = this.currentUserId();
    const readSeqMap = this.participantsWithReadAt();

    if (type === 'direct') {
      const partner = this.chatPartnerId();
      if (!partner) return false;
      const lastReadSeq = readSeqMap.get(partner);
      return lastReadSeq != null && lastReadSeq >= m.seq;
    }

    // group: достаточно, чтобы прочитал хотя бы один участник (в Telegram это показывается как "галочки").
    const others = [...readSeqMap.entries()].filter(([uid]) => uid !== cur);
    if (others.length === 0) return false;
    return others.some(([_, lastReadSeq]) => lastReadSeq != null && lastReadSeq >= m.seq);
  }

  private maybeAutoMarkAsRead(conversationId: string): void {
    const now = Date.now();
    if (now - this.lastAutoMarkAsReadAtMs < this.autoMarkAsReadThrottleMs) return;
    this.lastAutoMarkAsReadAtMs = now;
    const seq = this.computeMaxReadSeqFromViewport();
    if (Number.isFinite(seq) && seq > 0) {
      this.markReadSeq(conversationId, seq);
    }
  }

  /** Имя отправителя для группового чата (displayName и @username). */
  senderLabel(senderId: string): string {
    const map = this.participantsMap();
    const p = map.get(senderId);
    if (!p) return senderId;
    return p.username ? `${p.displayName} @${p.username}` : p.displayName;
  }

  senderAvatar(senderId: string): string | null {
    return this.participantsMap().get(senderId)?.avatarUrl ?? null;
  }

  private static readonly REACTION_FACEPILE_MAX = 3;

  /** До N пользователей для мини-фото в чипе реакции (стек как в Telegram). */
  reactionFacepileUserIds(g: MessageReactionGroup): string[] {
    const ids = g.userIds ?? [];
    if (ids.length <= ChatPage.REACTION_FACEPILE_MAX) return [...ids];
    return ids.slice(0, ChatPage.REACTION_FACEPILE_MAX);
  }

  /** Имя в пузырьке группы — только displayName (без @username), как в Telegram. */
  senderBubbleName(senderId: string): string {
    return this.participantsMap().get(senderId)?.displayName ?? senderId;
  }

  private static readonly TG_NAME_COLORS = [
    '#ff8b74',
    '#ff6b9d',
    '#c084fc',
    '#67b7ff',
    '#fbbf24',
    '#4ade80',
    '#2dd4bf',
    '#f87171',
    '#818cf8',
    '#fb923c',
  ] as const;

  /** Стабильный цвет имени участника (как в Telegram). */
  senderNameColor(senderId: string): string {
    let h = 0;
    for (let i = 0; i < senderId.length; i++) {
      h = Math.imul(31, h) + senderId.charCodeAt(i);
    }
    const idx = Math.abs(h) % ChatPage.TG_NAME_COLORS.length;
    return ChatPage.TG_NAME_COLORS[idx]!;
  }

  /** Цвет полоски и имени в цитате ответа — цвет автора исходного сообщения. */
  replyQuoteAccent(m: ChatMessage): string {
    const id = m.replyTo?.senderId;
    if (!id) return '#5288c1';
    return this.senderNameColor(id);
  }

  /** Первое входящее в группе подряд от того же отправителя — показываем имя в пузырьке. */
  isGroupIncomingRunStart(m: ChatMessage, index: number): boolean {
    if (this.conversationType() !== 'group' || this.isMyMessage(m)) return false;
    const list = this.messages();
    if (index <= 0) return true;
    return list[index - 1]!.senderId !== m.senderId;
  }

  /** Последнее в цепочке от того же отправителя — показываем аватар слева. */
  isGroupIncomingRunEnd(m: ChatMessage, index: number): boolean {
    if (this.conversationType() !== 'group' || this.isMyMessage(m)) return false;
    const list = this.messages();
    if (index >= list.length - 1) return true;
    return list[index + 1]!.senderId !== m.senderId;
  }

  /** Текст индикатора «печатает» с именами пользователей. */
  typingLabel(): string {
    const ids = Array.from(this.typingUserIds());
    const names = ids
      .filter((uid) => uid !== this.currentUserId())
      .map((uid) => this.participantsMap().get(uid)?.displayName ?? uid)
      .filter(Boolean);
    if (names.length === 0) return 'Кто-то печатает...';
    if (names.length === 1) return `${names[0]} печатает...`;
    if (names.length === 2) return `${names[0]} и ${names[1]} печатают...`;
    return `${names.slice(0, -1).join(', ')} и ${names[names.length - 1]} печатают...`;
  }

  formatTime(createdAt: string): string {
    return new Date(createdAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }

  /** Есть вложение-картинка или видео (не только голос). */
  messageHasPhotoOrVideo(m: ChatMessage): boolean {
    return (m.attachments ?? []).some((a) => a.type === 'image' || a.type === 'video');
  }

  /** Есть картинки, которые ещё не в кэше загрузки (для одного лоадера на блок медиа). */
  messageHasPendingImages(m: ChatMessage): boolean {
    const atts = m.attachments ?? [];
    const loaded = this.mediaImageLoadedKeys();
    const broken = this.brokenImageKeys();
    for (const att of atts) {
      if (att.type !== 'image') continue;
      if (broken.has(att.key)) continue;
      if (!loaded.has(att.key)) return true;
    }
    return false;
  }

  /** Фото/видео без текста и без голоса в том же сообщении — превью на всю ширину, время на превью. */
  isPhotoVideoCaptionless(m: ChatMessage): boolean {
    if (!this.messageHasPhotoOrVideo(m)) return false;
    if ((m.content ?? '').trim().length > 0) return false;
    const atts = m.attachments ?? [];
    if (atts.some((a) => a.type === 'voice')) return false;
    return true;
  }

  /** Несколько фото/видео подряд — компактная сетка (без голосовых в том же сообщении). */
  isPhotoVideoAlbum(m: ChatMessage): boolean {
    const atts = m.attachments ?? [];
    if (atts.some((a) => a.type === 'voice')) return false;
    const n = atts.filter((a) => a.type === 'image' || a.type === 'video').length;
    return n >= 2;
  }

  /** Класс мозаики для альбома: `tg-bubble-media--mosaic-2` … `mosaic-9`, либо `mosaic-many`. */
  photoVideoAlbumMosaicClasses(m: ChatMessage): Record<string, boolean> {
    if (!this.isPhotoVideoAlbum(m)) return {};
    const n = (m.attachments ?? []).filter((a) => a.type === 'image' || a.type === 'video').length;
    const capped = Math.min(n, 10);
    const key = capped >= 10 ? 'tg-bubble-media--mosaic-many' : `tg-bubble-media--mosaic-${capped}`;
    return { [key]: true };
  }

  formatDateSeparator(createdAt: string): string {
    const d = new Date(createdAt);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return 'Сегодня';
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    if (d.toDateString() === yesterday.toDateString()) return 'Вчера';
    if (d.getFullYear() === now.getFullYear()) {
      return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
    }
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  /** Таймер долгого нажатия на сообщение. */
  private longPressTimer: ReturnType<typeof setTimeout> | null = null;
  private longPressMessageId: string | null = null;
  /** Игнорировать следующий клик по сообщению (после открытия контекста долгим нажатием). */
  private ignoreNextMessageClick = false;
  /** Открывать ли контекстное меню "вверх" (когда снизу мало места). */
  contextMenuOpenUp = signal(false);
  /** Сдвиг полоски реакций и меню по X, чтобы не выходить за край viewport скролла. */
  contextMenuShiftX = signal(0);
  private contextCloseOnDocumentClick = (e: Event) => this.closeContextIfClickOutside(e);

  /** Короткая вибрация при открытии контекстного меню (как в Telegram). */
  private hapticMessageContextOpen(): void {
    if (!Capacitor.isNativePlatform()) return;
    void Haptics.impact({ style: ImpactStyle.Light });
  }

  /** Реакция на сообщение: заметный короткий отклик (impact надёжнее selectionChanged на Android). */
  private hapticReactionToggle(): void {
    if (!Capacitor.isNativePlatform()) return;
    void Haptics.impact({ style: ImpactStyle.Medium });
  }

  /** Режим ответа (свайп или из меню): лёгкий impact. */
  private hapticReplyActivated(): void {
    if (!Capacitor.isNativePlatform()) return;
    void Haptics.impact({ style: ImpactStyle.Light });
  }

  /** Сообщение ушло на сервер (отправка / голос / сохранение правки): короткое подтверждение. */
  private hapticOutgoingAck(): void {
    if (!Capacitor.isNativePlatform()) return;
    void Haptics.impact({ style: ImpactStyle.Light });
  }

  onMessagePointerDown(event: Event, m: ChatMessage): void {
    if (this.selectionMode()) return;
    this.longPressMessageId = m.id;
    this.longPressTimer = setTimeout(() => {
      if (this.longPressMessageId !== m.id) return;
      this.longPressTimer = null;
      this.longPressMessageId = null;
      this.messageContextMessageId.set(m.id);
      this.hapticMessageContextOpen();
      this.contextMenuShiftX.set(0);
      this.refreshContextSavedState(m.id);
      this.scheduleContextLayoutRefresh(m.id);
      this.addContextCloseListener();
      this.ignoreNextMessageClick = true;
      setTimeout(() => { this.ignoreNextMessageClick = false; }, 300);
    }, 500);
  }

  onMessagePointerUp(): void {
    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
    this.longPressMessageId = null;
  }

  closeMessageContext(): void {
    document.removeEventListener('click', this.contextCloseOnDocumentClick, true);
    this.messageContextMessageId.set(null);
    this.contextMenuOpenUp.set(false);
    this.contextMenuShiftX.set(0);
    this.contextMenuSaved.set(null);
  }

  private refreshContextSavedState(messageId: string): void {
    this.contextMenuSaved.set(null);
    this.api.getSavedMessageStatus(messageId).subscribe({
      next: (r) => {
        this.contextMenuSaved.set(!!r?.saved);
        this.refineContextMenuLayoutIfStillOpen(messageId);
      },
      error: () => {
        this.contextMenuSaved.set(false);
        this.refineContextMenuLayoutIfStillOpen(messageId);
      },
    });
  }

  closeReadersModal(): void {
    this.readersModalOpen.set(false);
    this.readersModalMessageId.set(null);
  }

  openReadersModal(m: ChatMessage): void {
    this.readersModalMessageId.set(m.id);
    this.readersModalOpen.set(true);
    this.closeMessageContext();
  }

  private getMessageReaders(m: ChatMessage | undefined): MessageReader[] {
    if (!m) return [];
    if (!this.isMyMessage(m)) return [];
    const type = this.conversationType();
    // В избранном считаем сообщение "прочитанным", но список читателей как в Telegram не имеет смысла.
    if (type === 'self') return [];

    const cur = this.currentUserId();
    if (!cur) return [];

    const readAtMap = this.participantsWithReadAt();
    const participants = this.participantsMap();

    const mapToEntry = (userId: string, lastReadSeq: number): MessageReader => {
      const p = participants.get(userId);
      return {
        userId,
        lastReadSeq,
        displayName: p?.displayName ?? userId,
        username: p?.username ?? null,
        avatarUrl: p?.avatarUrl ?? null,
      };
    };

    if (type === 'direct') {
      const recipient = this.chatPartnerId();
      if (!recipient) return [];
      const lastReadSeq = readAtMap.get(recipient);
      if (lastReadSeq == null) return [];
      if (lastReadSeq < m.seq) return [];
      return [mapToEntry(recipient, lastReadSeq)];
    }

    // group: показываем всех участников, которые дочитали до сообщения
    const others = [...readAtMap.entries()].filter(([uid, lastReadSeq]) => uid !== cur && lastReadSeq != null && lastReadSeq >= m.seq);
    const entries = others.map(([uid, lastReadSeq]) => mapToEntry(uid, lastReadSeq!));

    // Telegram-смысл: кто прочитал позже — обычно выше. Для стабильности добавим uid как вторичный ключ.
    entries.sort((a, b) => {
      const dt = b.lastReadSeq - a.lastReadSeq;
      return dt !== 0 ? dt : a.userId.localeCompare(b.userId);
    });

    return entries;
  }

  /** Закрыть контекстное меню при клике вне самого меню (в т.ч. под сообщением, в футере). */
  private closeContextIfClickOutside(e: Event): void {
    if (!this.messageContextMessageId()) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [e.target as EventTarget];
    const keepOpen = path.some((n) => {
      if (!(n instanceof HTMLElement)) return false;
      return (
        n.classList.contains('tg-context-actions') ||
        n.classList.contains('tg-reaction-quick-strip') ||
        n.tagName === 'ION-POPOVER' ||
        n.tagName === 'ION-MODAL'
      );
    });
    if (keepOpen) return;
    this.closeMessageContext();
  }

  private addContextCloseListener(): void {
    setTimeout(() => document.addEventListener('click', this.contextCloseOnDocumentClick, true), 0);
  }

  /** Правый клик по сообщению: открыть наше контекстное меню, заблокировать браузерное. */
  onMessageContextMenu(event: MouseEvent, m: ChatMessage): void {
    if (this.selectionMode()) return;
    event.preventDefault();
    event.stopPropagation();
    this.messageContextMessageId.set(m.id);
    this.hapticMessageContextOpen();
    this.contextMenuShiftX.set(0);
    this.refreshContextSavedState(m.id);
    this.scheduleContextLayoutRefresh(m.id);
    setTimeout(() => this.addContextCloseListener(), 0);
  }

  /** После смены DOM (пункты меню от API) пересчитать вылеты и скролл. */
  private refineContextMenuLayoutIfStillOpen(messageId: string): void {
    if (this.messageContextMessageId() !== messageId) return;
    requestAnimationFrame(() => {
      if (this.messageContextMessageId() !== messageId) return;
      this.applyContextMenuLayout(messageId);
    });
  }

  /**
   * Контекст только что открыт: ждём отрисовки полоски реакций и меню, затем
   * выравнивание по вертикали/горизонтали и подскролл к видимой области.
   */
  private scheduleContextLayoutRefresh(messageId: string): void {
    afterNextRender(
      () => {
        requestAnimationFrame(() => this.applyContextMenuLayout(messageId));
      },
      { injector: this.injector },
    );
  }

  /**
   * Направление меню (вверх/вниз) по фактической высоте и viewport скролла чата,
   * горизонтальный clamp полоски + меню, затем подскролл если блок всё ещё обрезан.
   */
  private applyContextMenuLayout(messageId: string): void {
    if (this.messageContextMessageId() !== messageId) return;
    const host = this.scrollContainerRef?.nativeElement;
    const scrollEl = this.contentScrollEl ?? host;
    if (!host || !scrollEl) return;

    const row = host.querySelector<HTMLElement>(`.tg-msg-row[data-message-id="${messageId}"]`);
    if (!row) return;

    const strip = row.querySelector<HTMLElement>('.tg-reaction-quick-strip');
    const menu = row.querySelector<HTMLElement>('.tg-context-actions');
    if (!strip || !menu) return;

    const box = scrollEl.getBoundingClientRect();
    const EDGE = 8;
    const menuGap = 6;

    const menuH = Math.ceil(menu.getBoundingClientRect().height);
    const rowRect = row.getBoundingClientRect();

    const spaceBelow = box.bottom - rowRect.bottom - EDGE;
    const spaceAbove = rowRect.top - box.top - EDGE;

    const fitsDown = spaceBelow >= menuH + menuGap;
    const fitsUp = spaceAbove >= menuH + menuGap;

    let openUp: boolean;
    if (fitsDown && fitsUp) {
      openUp = false;
    } else if (fitsUp && !fitsDown) {
      openUp = true;
    } else if (fitsDown && !fitsUp) {
      openUp = false;
    } else {
      openUp = spaceAbove >= spaceBelow;
    }

    this.contextMenuOpenUp.set(openUp);

    requestAnimationFrame(() => {
      if (this.messageContextMessageId() !== messageId) return;
      const stripEl = row.querySelector<HTMLElement>('.tg-reaction-quick-strip');
      const menuEl = row.querySelector<HTMLElement>('.tg-context-actions');
      if (!stripEl || !menuEl) return;

      const stripR = stripEl.getBoundingClientRect();
      const menuR = menuEl.getBoundingClientRect();
      const panelLeft = Math.min(stripR.left, menuR.left);
      const panelRight = Math.max(stripR.right, menuR.right);

      const lo = box.left + EDGE - panelLeft;
      const hi = box.right - EDGE - panelRight;
      let shift = 0;
      if (lo <= hi) {
        if (lo > 0) shift = lo;
        else if (hi < 0) shift = hi;
      } else {
        shift = (lo + hi) / 2;
      }
      this.contextMenuShiftX.set(Math.round(shift));

      requestAnimationFrame(() => {
        if (this.messageContextMessageId() !== messageId) return;
        this.ensureContextPanelInView(messageId, scrollEl);
      });
    });
  }

  private ensureContextPanelInView(messageId: string, scrollEl: HTMLElement): void {
    if (this.messageContextMessageId() !== messageId) return;
    const host = this.scrollContainerRef?.nativeElement;
    if (!host) return;
    const row = host.querySelector<HTMLElement>(`.tg-msg-row[data-message-id="${messageId}"]`);
    const strip = row?.querySelector<HTMLElement>('.tg-reaction-quick-strip');
    const menu = row?.querySelector<HTMLElement>('.tg-context-actions');
    if (!strip || !menu) return;

    const box = scrollEl.getBoundingClientRect();
    const pad = 8;
    const stripR = strip.getBoundingClientRect();
    const menuR = menu.getBoundingClientRect();
    const topAlign = Math.min(stripR.top, menuR.top);
    const bottomAlign = Math.max(stripR.bottom, menuR.bottom);

    let delta = 0;
    const t = topAlign - (box.top + pad);
    const b = bottomAlign - (box.bottom - pad);
    if (t < 0) delta += t;
    if (b > 0) delta += b;

    if (delta !== 0) {
      scrollEl.scrollBy({ top: delta, behavior: 'smooth' });
    }
  }

  /** Действие из контекстного меню: удалить одно сообщение. */
  async deleteMessageFromContext(): Promise<void> {
    const id = this.messageContextMessageId();
    if (!id) return;
    const m = this.messages().find((msg) => msg.id === id);
    if (!m || !this.isMyMessage(m)) return;
    const alert = await this.alertCtrl.create({
      header: 'Удалить сообщение?',
      buttons: [
        { text: 'Отмена', role: 'cancel' },
        { text: 'Удалить', role: 'destructive', handler: () => { this.closeMessageContext(); this.doDeleteMessages([id]); } },
      ],
    });
    await alert.present();
  }

  /** Действие из контекстного меню: ответить на сообщение. */
  replyFromContext(): void {
    const msg = this.contextMessage();
    if (!msg) return;
    this.setReplyTo(msg);
    this.closeMessageContext();
  }

  pinnedPreviewSender(pin: PinnedMessagePreview): string {
    if (pin.senderId === this.currentUserId()) return 'Вы';
    return this.participantsMap().get(pin.senderId)?.displayName ?? pin.senderId;
  }

  jumpToPinnedMessage(): void {
    const pin = this.pinnedMessage();
    const convoId = this.conversationId();
    if (!pin || !convoId) return;
    if (this.messages().some((m) => m.id === pin.id)) {
      this.highlightedMessageId.set(pin.id);
      requestAnimationFrame(() => {
        this.scrollToMessageCentered(pin.id);
        setTimeout(() => {
          if (this.highlightedMessageId() === pin.id) {
            this.highlightedMessageId.set(null);
          }
        }, 2000);
      });
      return;
    }
    this.chatSocket.getMessagesAround(convoId, pin.id, { before: 25, after: 25 }).subscribe({
      next: (res) => this.applyMessagesWindowAroundAnchor(res),
      error: () => {},
    });
  }

  pinFromContext(): void {
    const msg = this.contextMessage();
    const cid = this.conversationId();
    if (!msg || !cid || this.conversationType() === 'self') return;
    const cur = this.pinnedMessage();
    const nextId = cur?.id === msg.id ? null : msg.id;
    this.closeMessageContext();
    this.chatSocket.pinConversationMessage(cid, nextId).subscribe({
      next: () => {
        queueMicrotask(() => this.hapticOutgoingAck());
      },
      error: async () => {
        const t = await this.toastCtrl.create({
          message: 'Не удалось изменить закреп',
          duration: 2200,
          color: 'danger',
        });
        await t.present();
      },
    });
  }

  /** Выбор эмодзи в центрированной модалке реакций. */
  onReactionEmojiModalPick(emoji: string): void {
    const msg = this.reactionEmojiModalMessage();
    if (!emoji?.trim() || !msg) {
      this.closeReactionEmojiModal();
      return;
    }
    this.toggleReactionOnMessage(msg, emoji);
    this.closeReactionEmojiModal();
    this.closeMessageContext();
  }

  closeReactionEmojiModal(): void {
    this.reactionEmojiModalOpen.set(false);
    this.reactionEmojiModalMessage.set(null);
  }

  openReactionEmojiCenterModal(ev: Event, msg: ChatMessage): void {
    ev.stopPropagation();
    this.reactionEmojiModalMessage.set(msg);
    this.reactionEmojiModalOpen.set(true);
  }

  toggleReactionOnMessage(m: ChatMessage, emoji: string): void {
    const cid = this.conversationId();
    if (!cid) return;
    this.hapticReactionToggle();
    this.closeMessageContext();
    this.chatSocket.reactToMessage(cid, m.id, emoji).subscribe({ error: () => {} });
  }

  async toggleSaveFromContext(): Promise<void> {
    const msg = this.contextMessage();
    if (!msg) return;
    const saved = this.contextMenuSaved() === true;
    this.closeMessageContext();
    if (saved) {
      this.api.unsaveMessageById(msg.id).subscribe({
        next: async () => {
          const t = await this.toastCtrl.create({
            message: 'Убрано из избранного',
            duration: 1800,
            color: 'success',
          });
          await t.present();
        },
        error: async () => {
          const t = await this.toastCtrl.create({
            message: 'Не удалось убрать',
            duration: 2200,
            color: 'danger',
          });
          await t.present();
        },
      });
    } else {
      this.api.saveMessageById(msg.id).subscribe({
        next: async () => {
          const t = await this.toastCtrl.create({
            message: 'Сохранено',
            duration: 1800,
            color: 'success',
          });
          await t.present();
        },
        error: async () => {
          const t = await this.toastCtrl.create({
            message: 'Не удалось сохранить',
            duration: 2200,
            color: 'danger',
          });
          await t.present();
        },
      });
    }
  }

  /** Переслать сообщение: выбор чата в модалке (тот же или другой диалог). */
  async forwardMessageFromContext(): Promise<void> {
    const msg = this.contextMessage();
    const convId = this.conversationId();
    if (!msg || !convId) return;
    this.closeMessageContext();
    const list = await this.ensureForwardPickerConversations();
    if (!list.length) {
      const t = await this.toastCtrl.create({
        message: 'Нет чатов для пересылки',
        duration: 2000,
        color: 'warning',
      });
      await t.present();
      return;
    }
    const modal = await this.modalCtrl.create({
      component: ForwardPickChatModalComponent,
      componentProps: { conversations: list, currentConversationId: convId },
      cssClass: 'tg-forward-pick-modal',
    });
    await modal.present();
    const { data } = await modal.onDidDismiss<{ targetConversationId?: string }>();
    const targetId = data?.targetConversationId?.trim();
    if (!targetId) return;
    this.executeForwardToConversation(msg.id, convId, targetId);
  }

  private mergeConversationLists(
    a: ConversationListItem[],
    b: ConversationListItem[],
  ): ConversationListItem[] {
    const byId = new Map<string, ConversationListItem>();
    for (const c of b) byId.set(c.id, c);
    for (const c of a) byId.set(c.id, c);
    return [...byId.values()];
  }

  private sortConversationsForPicker(list: ConversationListItem[]): ConversationListItem[] {
    return list.slice().sort((x, y) => {
      const aIsFav = x.type === 'self';
      const bIsFav = y.type === 'self';
      if (aIsFav !== bIsFav) return aIsFav ? -1 : 1;
      const aTime = x.lastMessage?.createdAt ?? x.updatedAt;
      const bTime = y.lastMessage?.createdAt ?? y.updatedAt;
      return new Date(bTime).getTime() - new Date(aTime).getTime();
    });
  }

  private buildForwardPickerListFromStore(): ConversationListItem[] {
    const active = this.convListStore.activeConversations();
    const archived = this.convListStore.archivedConversations();
    return this.sortConversationsForPicker(this.mergeConversationLists(active, archived));
  }

  private async ensureForwardPickerConversations(): Promise<ConversationListItem[]> {
    let list = this.buildForwardPickerListFromStore();
    if (list.length > 0) return list;
    const [a, ar] = await Promise.all([
      firstValueFrom(
        this.chatSocket.listConversations({ archived: false }).pipe(catchError(() => of([]))),
      ),
      firstValueFrom(
        this.chatSocket.listConversations({ archived: true }).pipe(catchError(() => of([]))),
      ),
    ]);
    list = this.sortConversationsForPicker(this.mergeConversationLists(a, ar));
    return list;
  }

  private resolveConversationTitle(conversationId: string): string {
    const hit =
      this.convListStore.activeConversations().find((c) => c.id === conversationId) ??
      this.convListStore.archivedConversations().find((c) => c.id === conversationId);
    return hit?.title?.trim() || 'чат';
  }

  private executeForwardToConversation(
    messageId: string,
    sourceConversationId: string,
    targetConversationId: string,
  ): void {
    this.sending.set(true);
    this.chatSocket
      .sendMessage(targetConversationId, '', undefined, null, {
        messageId,
        sourceConversationId,
      })
      .subscribe({
        next: async (m) => {
          this.hapticOutgoingAck();
          const here = targetConversationId === this.conversationId();
          if (here) {
            this.messages.update((list) => {
              if (list.some((x) => x.id === m.id)) return list;
              this.appendIncomingMessageToNewestHistoryPageSegment(m.id);
              return [...list, m];
            });
            setTimeout(() => this.scrollToBottom(), 0);
            const t = await this.toastCtrl.create({
              message: 'Переслано',
              duration: 1200,
              color: 'success',
            });
            await t.present();
          } else {
            const title = this.resolveConversationTitle(targetConversationId);
            const t = await this.toastCtrl.create({
              message: `Переслано в «${title}»`,
              duration: 4000,
              color: 'success',
              buttons: [
                {
                  text: 'Открыть',
                  role: 'cancel',
                  handler: () => {
                    void this.router.navigate(['/chat/tabs/chats', targetConversationId]);
                  },
                },
              ],
            });
            await t.present();
          }
        },
        error: async (e) => {
          const err = (e as Error)?.message ?? 'Не удалось переслать';
          const t = await this.toastCtrl.create({ message: err, duration: 2000, color: 'danger' });
          await t.present();
        },
        complete: () => this.sending.set(false),
      });
  }

  /** Жалоба на сообщение в групповом чате (как в Telegram). */
  async reportMessageFromContext(): Promise<void> {
    if (this.conversationType() !== 'group') return;
    const id = this.messageContextMessageId();
    if (!id) return;
    const msg = this.messages().find((m) => m.id === id);
    const convId = this.conversationId();
    const gid = this.groupId();
    const gname = this.groupName() ?? 'Группа';
    if (!msg || this.isMyMessage(msg) || !convId || !gid) return;
    const label = this.senderBubbleName(msg.senderId);
    this.closeMessageContext();
    const modal = await this.modalCtrl.create({
      component: ReportModalComponent,
      componentProps: {
        targetType: 'message',
        groupId: gid,
        groupName: gname,
        reportedLabel: label,
        messageId: msg.id,
        conversationId: convId,
      },
    });
    await modal.present();
  }

  /** Установить сообщение для ответа (фокус на ввод, превью над полем). */
  setReplyTo(m: ChatMessage): void {
    const cid = this.conversationId();
    this.hapticReplyActivated();
    this.replyToMessage.set(m);
    this.editingMessageId.set(null);
    this.draft.set('');
    if (cid) this.clearDraftSynced(cid);
    setTimeout(() => {
      this.resizeDraftHeight();
      this.focusInput();
    }, 100);
  }

  /** Снять ответ на сообщение. */
  cancelReply(): void {
    this.replyToMessage.set(null);
  }

  /** Текст для превью ответа: контент сообщения или подпись для медиа/голосового. */
  getReplyPreviewContent(rep: ChatMessage | null): string {
    return conversationListPreviewText(rep, 'Сообщение');
  }

  private focusInput(): void {
    const el = document.querySelector('.tg-input') as HTMLInputElement | HTMLTextAreaElement | null;
    el?.focus();
  }

  onEmojiPicked(emoji: string): void {
    if (!emoji) return;
    const inputEl = this.draftInputRef?.nativeElement ?? (document.querySelector('.tg-input') as HTMLInputElement | HTMLTextAreaElement | null);
    const prev = this.draft();
    const start = inputEl?.selectionStart ?? prev.length;
    const end = inputEl?.selectionEnd ?? prev.length;
    const next = prev.slice(0, start) + emoji + prev.slice(end);
    this.draft.set(next);
    this.onDraftInput();
    this.scheduleDraftPersist();
    queueMicrotask(() => {
      if (!inputEl) return;
      inputEl.focus();
      const caret = start + emoji.length;
      inputEl.setSelectionRange(caret, caret);
    });
    void this.emojiPopover?.dismiss();
  }

  /** Действие из контекстного меню: перейти в режим редактирования сообщения. */
  editMessageFromContext(): void {
    const msg = this.contextMessage();
    if (!msg || !this.isMyMessage(msg)) return;
    this.replyToMessage.set(null);
    this.editingMessageId.set(msg.id);
    this.draft.set(msg.content);
    this.scheduleDraftPersist();
    this.closeMessageContext();
  }

  /** Отменить редактирование сообщения (очистить поле и editingMessageId). */
  cancelEdit(): void {
    const cid = this.conversationId();
    this.editingMessageId.set(null);
    this.draft.set('');
    if (cid) this.clearDraftSynced(cid);
    setTimeout(() => this.resizeDraftHeight(), 0);
  }

  /** Действие из контекстного меню: перейти в режим выбора и сразу выбрать это сообщение. */
  selectMessageFromContext(): void {
    const id = this.messageContextMessageId();
    if (!id) return;
    // Сначала включаем режим выбора, затем в следующий тик
    // отмечаем именно это сообщение выбранным и закрываем контекст.
    this.selectionMode.set(true);
    setTimeout(() => {
      this.selectedMessageIds.set(new Set([id]));
      this.closeMessageContext();
    }, 0);
  }

  toggleSelection(m: ChatMessage): void {
    if (!this.selectionMode()) return;
    this.selectedMessageIds.update((set) => {
      const next = new Set(set);
      if (next.has(m.id)) next.delete(m.id);
      else next.add(m.id);
      return next;
    });
  }

  clearSelection(): void {
    this.selectionMode.set(false);
    this.selectedMessageIds.set(new Set());
  }

  /** Удалить выбранные сообщения (только свои). */
  async deleteSelectedMessages(): Promise<void> {
    const ids = Array.from(this.selectedMessageIds());
    const myIds = this.messages()
      .filter((m) => ids.includes(m.id) && this.isMyMessage(m))
      .map((m) => m.id);
    if (myIds.length === 0) return;
    const alert = await this.alertCtrl.create({
      header: 'Удалить выбранные сообщения?',
      message: myIds.length === 1 ? '1 сообщение будет удалено.' : `Будет удалено сообщений: ${myIds.length}.`,
      buttons: [
        { text: 'Отмена', role: 'cancel' },
        { text: 'Удалить', role: 'destructive', handler: () => { this.clearSelection(); this.doDeleteMessages(myIds); } },
      ],
    });
    await alert.present();
  }

  private async doDeleteMessages(ids: string[]): Promise<void> {
    const id = this.conversationId();
    if (!id || ids.length === 0) return;
    this.chatSocket.deleteMessages(id, ids).subscribe({
      next: (res) => {
        const deleted = new Set(res.deletedIds ?? []);
        this.messages.update((list) => list.filter((m) => !deleted.has(m.id)));
        this.pruneOlderHistoryPageSegments(deleted);
        this.selectedMessageIds.update((set) => {
          const next = new Set(set);
          deleted.forEach((id) => next.delete(id));
          return next;
        });
        this.toastCtrl.create({ message: 'Сообщения удалены', duration: 1500, color: 'success' }).then((t) => t.present());
      },
      error: async (e) => {
        const msg = (e as Error)?.message ?? 'Не удалось удалить';
        const t = await this.toastCtrl.create({ message: msg, duration: 2000, color: 'danger' });
        await t.present();
      },
    });
  }

  /** Отправка индикатора «печатает» с задержкой (чтобы не спамить). */
  private typingTimeout: ReturnType<typeof setTimeout> | null = null;
  onDraftInput(): void {
    const id = this.conversationId();
    if (!id) return;
    this.chatSocket.sendTyping(id, true);
    if (this.typingTimeout) clearTimeout(this.typingTimeout);
    this.typingTimeout = setTimeout(() => {
      this.chatSocket.sendTyping(id, false);
      this.typingTimeout = null;
    }, 2000);
  }

  /** Обработчик ввода в поле сообщения: синхронизация draft, индикатор печати, авто-высота. */
  onDraftInputEl(ev: Event): void {
    const el = ev.target as HTMLTextAreaElement;
    this.draft.set(el.value);
    this.onDraftInput();
    this.scheduleDraftPersist();
    this.resizeDraftHeight();
  }

  private scheduleDraftPersist(): void {
    const cid = this.conversationId();
    if (!cid) return;
    if (this.draftPersistTimer) clearTimeout(this.draftPersistTimer);
    this.draftPersistTimer = setTimeout(() => {
      this.draftPersistTimer = null;
      const id = this.conversationId();
      if (id) {
        const t = this.draft();
        this.draftStorage.save(id, t);
        this.api.putConversationDraft(id, t).pipe(catchError(() => of(null))).subscribe();
      }
    }, 400);
  }

  private flushDraftPersistTimer(): void {
    if (!this.draftPersistTimer) return;
    clearTimeout(this.draftPersistTimer);
    this.draftPersistTimer = null;
    const id = this.conversationId();
    if (id) {
      const t = this.draft();
      this.draftStorage.save(id, t);
      this.api.putConversationDraft(id, t).pipe(catchError(() => of(null))).subscribe();
    }
  }

  private clearDraftSynced(conversationId: string): void {
    this.draftStorage.remove(conversationId);
    this.api.putConversationDraft(conversationId, '').pipe(catchError(() => of(null))).subscribe();
  }

  /** Подстроить высоту textarea под содержимое (до 40% высоты чата). */
  private resizeDraftHeight(): void {
    const ta = this.draftInputRef?.nativeElement;
    if (!ta) return;
    ta.style.height = 'auto';
    const maxH = Math.min(window.innerHeight * 0.4, 320);
    ta.style.height = `${Math.min(Math.max(ta.scrollHeight, 40), maxH)}px`;
  }

  async send() {
    const id = this.conversationId();
    const text = this.draft().trim();
    const attachments = this.pendingAttachments();
    const editId = this.editingMessageId();
    if (!id || this.sending()) return;
    if (this.directIBlocked()) return;
    if (this.directCannotSend() && !editId) return;
    if (editId) {
      if (!text) return;
      this.chatSocket.sendTyping(id, false);
      this.sending.set(true);
      this.chatSocket.editMessage(id, editId, text).subscribe({
        next: (m) => {
          this.hapticOutgoingAck();
          this.editingMessageId.set(null);
          this.draft.set('');
          this.clearDraftSynced(id);
          setTimeout(() => this.resizeDraftHeight(), 0);
          this.messages.update((list) =>
            list.map((msg) =>
              msg.id === m.id
                ? {
                    ...msg,
                    content: m.content,
                    attachments: m.attachments,
                    editedAt: m.editedAt ?? null,
                    forwardedFrom: m.forwardedFrom,
                  }
                : msg,
            ),
          );
          this.toastCtrl.create({ message: 'Сообщение изменено', duration: 1500, color: 'success' }).then((t) => t.present());
        },
        error: async (e) => {
          const errMsg = (e as Error)?.message ?? 'Не удалось изменить сообщение';
          const toast = await this.toastCtrl.create({ message: errMsg, duration: 2000, color: 'danger' });
          await toast.present();
        },
        complete: () => this.sending.set(false),
      });
      return;
    }
    if (!text && attachments.length === 0) return;
    if (this.typingTimeout) {
      clearTimeout(this.typingTimeout);
      this.typingTimeout = null;
    }
    this.chatSocket.sendTyping(id, false);
    this.sending.set(true);
    const attachmentsToSend = attachments.map((a) => ({
      type: a.type,
      key: a.key,
      ...(a.durationMs != null ? { durationMs: a.durationMs } : {}),
    }));
    const replyId = this.replyToMessage()?.id ?? null;
    this.chatSocket.sendMessage(id, text, attachmentsToSend, replyId).subscribe({
      next: (m) => {
        this.hapticOutgoingAck();
        this.draft.set('');
        this.clearDraftSynced(id);
        setTimeout(() => this.resizeDraftHeight(), 0);
        this.pendingAttachments.set([]);
        this.replyToMessage.set(null);
        this.messages.update((list) => {
          if (list.some((msg) => msg.id === m.id)) return list;
          this.appendIncomingMessageToNewestHistoryPageSegment(m.id);
          return [...list, m];
        });
        setTimeout(() => this.scrollToBottom(), 0);
      },
      error: async (e) => {
        const msg = (e as Error)?.message || (e as { error?: { message?: string } })?.error?.message || 'Не удалось отправить сообщение';
        const toast = await this.toastCtrl.create({ message: msg, duration: 2000, color: 'danger' });
        await toast.present();
      },
      complete: () => this.sending.set(false),
    });
  }

  // ===== Voice recording gestures =====
  async onVoicePressStart(ev: PointerEvent | MouseEvent | TouchEvent): Promise<void> {
    if (!this.voiceRecordButtonEnabled) return;
    // Игнорируем повторный старт, пока ещё не завершили предыдущий
    if (this.sending() || this.uploadingAttachment() || this.editingMessageId()) return;
    const convoId = this.conversationId();
    if (!convoId) return;
    if (this.voiceRecording()) return;

    const pt = this.getPoint(ev);
    this.voiceStartX = pt.x;
    this.voiceStartY = pt.y;
    this.voiceGestureActive = true;
    this.voiceCancelling.set(false);
    this.voiceDurationMs.set(0);
    this.voiceLevel.set(0);
    this.voiceRecording.set(true);

    // Ловим отпускание и движение даже за пределами кнопки
    window.addEventListener('pointerup', this.voiceGlobalEnd, true);
    window.addEventListener('pointermove', this.voiceGlobalMove, true);

    try {
      await this.voiceRecorder.start((lvl) => this.voiceLevel.set(lvl));
    } catch (e) {
      this.voiceRecording.set(false);
      this.voiceGestureActive = false;
      const msg = (e as Error)?.message ?? 'Нет доступа к микрофону';
      const t = await this.toastCtrl.create({ message: msg, duration: 2200, color: 'danger' });
      await t.present();
      return;
    }

    this.voiceTimer = setInterval(() => {
      if (!this.voiceRecording()) return;
      this.voiceDurationMs.update((v: number) => v + 100);
    }, 100);
  }

  onVoicePressMove(ev: PointerEvent | MouseEvent | TouchEvent): void {
    if (!this.voiceGestureActive || !this.voiceRecording()) return;
    const pt = this.getPoint(ev);
    const dx = pt.x - this.voiceStartX;

    // Движение влево — отмена, вправо/назад — вернуться к отправке
    if (dx < -40) {
      this.voiceCancelling.set(true);
    } else {
      this.voiceCancelling.set(false);
    }
  }

  async onVoicePressEnd(): Promise<void> {
    if (!this.voiceRecording()) return;
    await this.finishOrCancelVoice();
  }

  private async onVoiceGlobalEnd(ev: PointerEvent): Promise<void> {
    if (!this.voiceRecording()) return;
    await this.finishOrCancelVoice();
  }

  private onVoiceGlobalMove(ev: PointerEvent): void {
    if (!this.voiceGestureActive || !this.voiceRecording()) return;
    this.onVoicePressMove(ev);
  }

  async onVoiceCancelClick(): Promise<void> {
    if (!this.voiceRecording()) return;
    this.voiceCancelling.set(true);
    await this.finishOrCancelVoice();
  }

  async onVoiceSendClick(): Promise<void> {
    if (!this.voiceRecording()) return;
    this.voiceCancelling.set(false);
    await this.finishOrCancelVoice();
  }

  private async finishOrCancelVoice(): Promise<void> {
    const convoId = this.conversationId();
    if (!convoId) return;
    const cancel = this.voiceCancelling();

    this.voiceGestureActive = false;
    this.voiceRecording.set(false);
    this.voiceCancelling.set(false);
    if (this.voiceTimer) {
      clearInterval(this.voiceTimer);
      this.voiceTimer = null;
    }

    // Снимаем глобальные обработчики
    window.removeEventListener('pointerup', this.voiceGlobalEnd, true);
    window.removeEventListener('pointermove', this.voiceGlobalMove, true);

    if (cancel) {
      await this.voiceRecorder.cancel();
      return;
    }

    let res: { blob: Blob; mimeType: string; durationMs: number };
    try {
      res = await this.voiceRecorder.stop();
    } catch (e) {
      const msg = (e as Error)?.message ?? 'Не удалось записать';
      const t = await this.toastCtrl.create({ message: msg, duration: 2000, color: 'danger' });
      await t.present();
      return;
    }

    // Слишком коротко — не отправляем (как в TG)
    if (res.durationMs < 600 || res.blob.size < 800) {
      const t = await this.toastCtrl.create({ message: 'Слишком коротко', duration: 1000, color: 'medium' });
      await t.present();
      return;
    }

    const ext = this.mimeToExt(res.mimeType);
    const file = new File([res.blob], `voice-${Date.now()}.${ext}`, { type: res.mimeType || res.blob.type || 'audio/webm' });

    // Загружаем и отправляем как message с voice attachment
    this.sending.set(true);
    if (this.mediaService.useChunkedUpload(file)) {
      this.mediaService.uploadResumable(file, convoId).subscribe({
        next: (ev) => {
          if (ev.error) {
            this.toastCtrl.create({ message: ev.error, duration: 2000, color: 'danger' }).then((t) => t.present());
            return;
          }
          if (ev.result) {
            this.sendVoiceMessage(convoId, ev.result.key, res.durationMs);
          }
        },
        error: (e) => {
          const msg = (e as Error)?.message ?? 'Ошибка загрузки';
          this.toastCtrl.create({ message: msg, duration: 2000, color: 'danger' }).then((t) => t.present());
        },
        complete: () => this.sending.set(false),
      });
    } else {
      this.mediaService.upload(file, convoId).subscribe({
        next: (up) => this.sendVoiceMessage(convoId, up.key, res.durationMs),
        error: (e) => {
          const msg = (e as Error)?.message ?? 'Ошибка загрузки';
          this.toastCtrl.create({ message: msg, duration: 2000, color: 'danger' }).then((t) => t.present());
        },
        complete: () => this.sending.set(false),
      });
    }
  }

  private sendVoiceMessage(conversationId: string, key: string, durationMs: number): void {
    const replyId = this.replyToMessage()?.id ?? null;
    this.chatSocket.sendTyping(conversationId, false);
    this.chatSocket
      .sendMessage(conversationId, '', [{ type: 'voice', key, durationMs }], replyId)
      .subscribe({
        next: (m) => {
          this.hapticOutgoingAck();
          this.replyToMessage.set(null);
          this.messages.update((list) => {
            if (list.some((x) => x.id === m.id)) return list;
            this.appendIncomingMessageToNewestHistoryPageSegment(m.id);
            return [...list, m];
          });
          setTimeout(() => this.scrollToBottom(), 0);
        },
        error: (e) => {
          const msg = (e as Error)?.message ?? 'Не удалось отправить голосовое';
          this.toastCtrl.create({ message: msg, duration: 2000, color: 'danger' }).then((t) => t.present());
        },
      });
  }

  private getPoint(ev: PointerEvent | MouseEvent | TouchEvent): { x: number; y: number } {
    // PointerEvent (основной путь на современных браузерах)
    if ('pointerType' in ev) {
      const p = ev as PointerEvent;
      return { x: p.clientX, y: p.clientY };
    }
    // TouchEvent (fallback)
    if ('touches' in ev) {
      const t = (ev as TouchEvent).touches[0] ?? (ev as TouchEvent).changedTouches[0];
      return { x: t?.clientX ?? 0, y: t?.clientY ?? 0 };
    }
    // MouseEvent (fallback)
    const m = ev as MouseEvent;
    return { x: m.clientX, y: m.clientY };
  }

  private mimeToExt(mime: string): string {
    const m = (mime || '').toLowerCase();
    if (m.includes('audio/ogg')) return 'ogg';
    if (m.includes('audio/mp4') || m.includes('audio/m4a')) return 'm4a';
    if (m.includes('audio/aac')) return 'aac';
    return 'webm';
  }

  // ===== Voice playback =====
  toggleVoice(att: ChatMessageAttachment, m: ChatMessage): void {
    if (att.type !== 'voice') return;
    const id = m.id;
    const a = this.voiceAudio;
    if (this.voiceActiveMessageId() === id && a) {
      // pause/resume on same message
      if (a.paused) {
        void a.play().catch(() => {});
      } else {
        a.pause();
      }
      return;
    }
    // switch to another message
    this.queuePersistAttachmentBlobToIdb(att.key);
    this.startVoicePlayback(id, this.getMediaUrl(att));
  }

  isVoicePlaying(messageId: string): boolean {
    const a = this.voiceAudio;
    return this.voiceActiveMessageId() === messageId && !!a && !a.paused;
  }

  voicePlayedBars(messageId: string, durationMs: number | undefined, totalBars: number): number {
    if (this.voiceActiveMessageId() !== messageId || totalBars <= 0) return 0;
    const a = this.voiceAudio;
    // Для прогресса стараемся использовать "реальную" длительность аудио из metadata,
    // но не больше durationMs, которую мы знаем из записи/сервера (она может быть чуть завышена).
    let denomMs = durationMs && durationMs > 0 ? durationMs : 0;
    if (a && Number.isFinite(a.duration) && a.duration > 0) {
      const metaMs = Math.floor(a.duration * 1000);
      denomMs = denomMs > 0 ? Math.min(denomMs, metaMs) : metaMs;
    }
    if (!denomMs || denomMs <= 0) return 0;

    const pct = Math.max(0, Math.min(1, this.voiceTimeMs() / denomMs));
    // Для коротких сообщений лучше ceil: чтобы последние палочки успевали "докраситься" до окончания.
    return Math.max(0, Math.min(totalBars, Math.ceil(pct * totalBars)));
  }

  getVoiceBars(messageId: string): number[] {
    let arr = this.voiceBarsCache.get(messageId);
    if (arr) return arr;
    // Простая детерминированная "шумовая" форма по id сообщения
    const len = 50;
    const out: number[] = [];
    let seed = 0;
    for (let i = 0; i < messageId.length; i++) {
      seed = (seed * 31 + messageId.charCodeAt(i)) >>> 0;
    }
    for (let i = 0; i < len; i++) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      const v = 1 + (seed % 5); // 1..5
      out.push(v);
    }
    this.voiceBarsCache.set(messageId, out);
    return out;
  }

  formatVoiceTime(messageId: string, durationMs?: number): string {
    const active = this.voiceActiveMessageId() === messageId;
    const cur = active ? Math.floor(this.voiceTimeMs() / 1000) : 0;
    const total = Math.max(0, Math.floor((durationMs ?? 0) / 1000));
    const left = active && total > 0 ? Math.max(0, total - cur) : total;
    const mm = String(Math.floor(left / 60)).padStart(1, '0');
    const ss = String(left % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }

  private startVoicePlayback(messageId: string, url: string): void {
    this.stopVoicePlayback();
    const audio = new Audio(url);
    audio.preload = 'metadata';
    (audio as any).playsInline = true;
    this.voiceAudio = audio;
    this.voiceActiveMessageId.set(messageId);
    this.voiceTimeMs.set(0);

    audio.addEventListener('ended', () => this.stopVoicePlayback(), { once: true });
    audio.addEventListener('pause', () => {
      // Останавливаем RAF, но сохраняем activeMessageId и текущий timeMs
      if (this.voiceRaf != null) cancelAnimationFrame(this.voiceRaf);
      this.voiceRaf = null;
      this.voiceTimeMs.set(Math.floor(audio.currentTime * 1000));
    });
    audio.addEventListener('play', () => {
      // Возобновляем обновление времени
      if (this.voiceRaf != null) cancelAnimationFrame(this.voiceRaf);
      const tick = () => {
        if (this.voiceAudio !== audio) return;
        this.voiceTimeMs.set(Math.floor(audio.currentTime * 1000));
        this.voiceRaf = requestAnimationFrame(tick);
      };
      this.voiceRaf = requestAnimationFrame(tick);
    });
    void audio.play().catch(() => {
      this.stopVoicePlayback();
    });

    // tick запустится через play listener
  }

  private stopVoicePlayback(): void {
    if (this.voiceRaf != null) cancelAnimationFrame(this.voiceRaf);
    this.voiceRaf = null;
    const a = this.voiceAudio;
    this.voiceAudio = null;
    if (a) {
      try {
        a.pause();
        a.src = '';
      } catch {
        // ignore
      }
    }
    this.voiceActiveMessageId.set(null);
    this.voiceTimeMs.set(0);
  }

  triggerAttach(): void {
    if (!this.fileInput) {
      const el = document.createElement('input');
      el.type = 'file';
      el.accept = 'image/*,video/*';
      el.multiple = true;
      el.style.display = 'none';
      el.addEventListener('change', () => this.onFilesSelected(el));
      document.body.appendChild(el);
      this.fileInput = el;
    }
    this.fileInput.value = '';
    this.fileInput.click();
  }

  private onFilesSelected(input: HTMLInputElement): void {
    const files = input.files;
    if (!files?.length) return;
    const id = this.conversationId();
    if (!id) return;
    this.uploadingAttachment.set(true);
    let done = 0;
    const total = files.length;
    const err = (msg: string) => {
      this.toastCtrl.create({ message: msg, duration: 2000, color: 'danger' }).then((t) => t.present());
    };
    const checkDone = () => {
      done++;
      if (done === total) {
        this.uploadingAttachment.set(false);
        this.uploadProgress.set({});
      }
    };
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const mime = (file.type || '').toLowerCase();
      if (!/^image\//.test(mime) && !/^video\//.test(mime)) {
        err(`Недопустимый тип: ${file.name}`);
        checkDone();
        continue;
      }
      const uploadKey = `upload-${Date.now()}-${i}`;
      if (this.mediaService.useChunkedUpload(file)) {
        this.uploadProgress.update((prev) => ({
          ...prev,
          [uploadKey]: { progress: 0, fileName: file.name },
        }));
        this.mediaService.uploadResumable(file, id).subscribe({
          next: (ev) => {
            if (ev.error) {
              err(ev.error);
              this.uploadProgress.update((prev) => {
                const next = { ...prev };
                delete next[uploadKey];
                return next;
              });
              checkDone();
              return;
            }
            this.uploadProgress.update((prev) => ({
              ...prev,
              [uploadKey]: { progress: ev.progress, fileName: file.name },
            }));
            if (ev.result) {
              this.pendingAttachments.update((prev) => [
                ...prev,
                { type: ev.result!.type, key: ev.result!.key, url: ev.result!.url },
              ]);
              this.uploadProgress.update((p) => {
                const next = { ...p };
                delete next[uploadKey];
                return next;
              });
              checkDone();
            }
          },
          error: (e) => {
            err((e as Error)?.message || 'Ошибка загрузки');
            this.uploadProgress.update((p) => {
              const next = { ...p };
              delete next[uploadKey];
              return next;
            });
            checkDone();
          },
        });
      } else {
        this.mediaService.upload(file, id).subscribe({
          next: (res) => {
            this.pendingAttachments.update((prev) => [...prev, { type: res.type, key: res.key, url: res.url }]);
            checkDone();
          },
          error: (e) => {
            err((e as Error)?.message || 'Ошибка загрузки');
            checkDone();
          },
        });
      }
    }
  }

  removePendingAttachment(index: number): void {
    this.pendingAttachments.update((prev) => prev.filter((_, i) => i !== index));
  }

  private revokeLocalAttachmentBlobUrls(): void {
    const cur = this.localAttachmentBlobUrls();
    for (const u of Object.values(cur)) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        /* ignore */
      }
    }
    this.localAttachmentBlobUrls.set({});
  }

  private async runWarmAttachmentBlobsFromIdb(): Promise<void> {
    const uid = this.currentUserId();
    const seq = ++this.attachmentWarmSeq;
    const msgs = this.messages();
    if (!uid) {
      this.revokeLocalAttachmentBlobUrls();
      return;
    }
    const keys = new Set<string>();
    for (const m of msgs) {
      for (const a of m.attachments ?? []) {
        if (a.type === 'image' || a.type === 'video' || a.type === 'voice') {
          keys.add(a.key);
        }
      }
    }
    if (keys.size === 0) {
      this.revokeLocalAttachmentBlobUrls();
      return;
    }
    const blobs = await this.attachmentBlobCache.getMany(uid, [...keys]);
    if (seq !== this.attachmentWarmSeq) return;
    const prev = this.localAttachmentBlobUrls();
    const next: Record<string, string> = {};
    for (const k of keys) {
      const blob = blobs.get(k);
      if (blob) {
        next[k] = prev[k] ?? URL.createObjectURL(blob);
      }
    }
    for (const [k, url] of Object.entries(prev)) {
      if (next[k] !== url) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          /* ignore */
        }
      }
    }
    this.localAttachmentBlobUrls.set(next);
    this.mediaImageLoadedKeys.update((old) => {
      const n = new Set(old);
      for (const m of msgs) {
        for (const a of m.attachments ?? []) {
          if (a.type === 'image' && blobs.has(a.key)) n.add(a.key);
        }
      }
      return n;
    });
  }

  private findAttachmentByMediaKey(mediaKey: string): ChatMessageAttachment | null {
    for (const m of this.messages()) {
      for (const a of m.attachments ?? []) {
        if (a.key === mediaKey) return a;
      }
    }
    return null;
  }

  /** Прямой URL API (не blob:), для сохранения в IndexedDB после показа. */
  buildApiMediaUrl(att: ChatMessageAttachment): string {
    if (att.url) return att.url;
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('auth_token') : '';
    return `${environment.apiUrl}/media/${encodeURIComponent(att.key)}?token=${encodeURIComponent(token || '')}`;
  }

  private queuePersistAttachmentBlobToIdb(mediaKey: string): void {
    const uid = this.currentUserId();
    if (!uid) return;
    const att = this.findAttachmentByMediaKey(mediaKey);
    if (!att || (att.type !== 'image' && att.type !== 'video' && att.type !== 'voice')) return;
    const url = this.buildApiMediaUrl(att);
    void fetch(url)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('media fetch'))))
      .then((blob) => {
        if (blob.size && this.currentUserId() === uid) {
          void this.attachmentBlobCache.put(uid, mediaKey, blob);
        }
      })
      .catch(() => {});
  }

  /** Видео: после метаданных сохраняем blob в IndexedDB для офлайн-повтора. */
  onVideoAttachmentReady(mediaKey: string): void {
    this.queuePersistAttachmentBlobToIdb(mediaKey);
    this.onChatMediaLayoutChanged();
  }

  /** Пометить картинку как не загрузившуюся (показать иконку вместо img). */
  markImageBroken(key: string): void {
    this.brokenImageKeys.update((set) => {
      const next = new Set(set);
      next.add(key);
      return next;
    });
  }

  /** Успешная загрузка превью картинки в пузыре — убрать лоадер и пересчитать низ скролла. */
  onMediaImageLoaded(key: string): void {
    this.mediaImageLoadedKeys.update((set) => {
      if (set.has(key)) return set;
      const next = new Set(set);
      next.add(key);
      return next;
    });
    this.queuePersistAttachmentBlobToIdb(key);
    this.onChatMediaLayoutChanged();
  }

  /** Кэш SafeUrl по URL, чтобы не создавать новый объект при каждом CD — иначе видео/картинки мигают. */
  private mediaUrlSafeCache = new Map<string, SafeUrl>();
  private static readonly MEDIA_URL_CACHE_MAX = 500;

  /** URL для отображения медиа: локальный blob из IndexedDB, иначе S3 url или API с токеном. */
  getMediaUrl(att: ChatMessageAttachment): string {
    const blobUrl = this.localAttachmentBlobUrls()[att.key];
    if (blobUrl) return blobUrl;
    if (att.url) return att.url;
    return this.buildApiMediaUrl(att);
  }

  /** Безопасный URL для привязки к [src] img/video. Кэшируем по URL, чтобы один и тот же src давал один и тот же SafeUrl — иначе при каждом change detection видео перезагружается и мигает. */
  getMediaUrlSafe(att: ChatMessageAttachment): SafeUrl {
    const url = this.getMediaUrl(att);
    let safe = this.mediaUrlSafeCache.get(url);
    if (!safe) {
      if (this.mediaUrlSafeCache.size >= ChatPage.MEDIA_URL_CACHE_MAX) {
        this.mediaUrlSafeCache.clear();
      }
      safe = this.sanitizer.bypassSecurityTrustUrl(url);
      this.mediaUrlSafeCache.set(url, safe);
    }
    return safe;
  }

  /** Клик по медиа: в режиме выбора — переключить выбор, иначе — открыть галерею. */
  onMediaClick(event: Event, message: ChatMessage, att: ChatMessageAttachment): void {
    if (this.selectionMode()) {
      event.stopPropagation();
      this.toggleSelection(message);
    } else {
      void this.openImageGallery(message, att, event);
    }
  }

  /** Открыть карусель просмотра картинок сообщения. */
  async openImageGallery(
    message: ChatMessage,
    clickedAttachment: ChatMessageAttachment,
    event?: Event,
  ): Promise<void> {
    if (this.ignoreNextMessageClick) return;
    const imageAttachments = (message.attachments ?? []).filter((a) => a.type === 'image');
    if (imageAttachments.length === 0) return;
    const photos = imageAttachments.map((a) => this.getMediaUrl(a));
    const initialIndex = imageAttachments.findIndex((a) => a.key === clickedAttachment.key);
    let expandFrom: GalleryExpandOrigin | undefined;
    if (event?.currentTarget instanceof HTMLElement) {
      const r = event.currentTarget.getBoundingClientRect();
      expandFrom = { x: r.left, y: r.top, width: r.width, height: r.height };
    }
    let runPhotoGalleryExpandExit: (() => Promise<void>) | undefined;
    let galleryModal: Awaited<ReturnType<ModalController['create']>>;
    galleryModal = await this.modalCtrl.create({
      component: PhotoGalleryModalComponent,
      componentProps: {
        photos,
        initialIndex: initialIndex >= 0 ? initialIndex : 0,
        chatTitle: this.title(),
        messageSentAt: message.createdAt,
        expandFrom,
        expandHeroUrl: this.getMediaUrl(clickedAttachment),
        registerExpandExit: (fn: () => Promise<void>) => {
          runPhotoGalleryExpandExit = fn;
        },
        attachmentKeys: imageAttachments.map((a) => a.key),
        onDeleteMessage: this.isMyMessage(message)
          ? (key: string) => void this.confirmDeleteFromGalleryModal(galleryModal, message.id, key)
          : undefined,
      },
      cssClass: 'fullscreen-modal',
      animated: false,
      backdropDismiss: true,
      canDismiss: async () => {
        try {
          if (runPhotoGalleryExpandExit) {
            await runPhotoGalleryExpandExit();
          }
        } catch {
          /* иначе модалка может зависнуть */
        }
        return true;
      },
    });
    await galleryModal.present();
  }

  /** Удаление из полноэкранной галереи: одно фото или альбом с выбором. */
  private async confirmDeleteFromGalleryModal(
    galleryModal: Awaited<ReturnType<ModalController['create']>>,
    messageId: string,
    currentAttachmentKey: string,
  ): Promise<void> {
    const msg = this.messages().find((m) => m.id === messageId);
    if (!msg || !this.isMyMessage(msg)) return;
    const imageAttachments = (msg.attachments ?? []).filter((a) => a.type === 'image');
    const n = imageAttachments.length;
    if (n === 0) return;
    const convId = this.conversationId();
    if (!convId) return;

    if (n === 1) {
      const alert = await this.alertCtrl.create({
        header: 'Удалить фото?',
        message: 'Будет удалено 1 фото. Сообщение удалится у всех.',
        buttons: [
          { text: 'Отмена', role: 'cancel' },
          {
            text: 'Удалить',
            role: 'destructive',
            handler: () => {
              void galleryModal.dismiss().then(() => this.doDeleteMessages([msg.id]));
            },
          },
        ],
      });
      await alert.present();
      return;
    }

    const found = imageAttachments.some((a) => a.key === currentAttachmentKey);
    if (!found) {
      const t = await this.toastCtrl.create({
        message: 'Это фото уже изменено или удалено. Закройте просмотр.',
        duration: 2500,
        color: 'warning',
      });
      await t.present();
      return;
    }

    const remainingAfterOne = n - 1;
    const alert = await this.alertCtrl.create({
      header: 'Удалить фото',
      message: `В сообщении ${n} фотографий.\n\n• Только выбранное — удалится 1 фото, в сообщении останется ${remainingAfterOne}.\n• Все фото (${n} шт.) — удалятся все фотографии, сообщение пропадёт у всех.`,
      buttons: [
        { text: 'Отмена', role: 'cancel' },
        {
          text: `Только выбранное (останется ${remainingAfterOne})`,
          handler: () => {
            const all = msg.attachments ?? [];
            const keepKeys = all
              .filter((a) => !(a.type === 'image' && a.key === currentAttachmentKey))
              .map((a) => a.key);
            this.chatSocket.patchMessageAttachments(convId, msg.id, keepKeys).subscribe({
              next: () => {
                void galleryModal.dismiss();
              },
              error: async (e) => {
                const text = (e as Error)?.message ?? 'Не удалось удалить вложение';
                const toast = await this.toastCtrl.create({
                  message: text,
                  duration: 2200,
                  color: 'danger',
                });
                await toast.present();
              },
            });
          },
        },
        {
          text: `Все фото (${n} шт.)`,
          role: 'destructive',
          handler: () => {
            void galleryModal.dismiss().then(() => this.doDeleteMessages([msg.id]));
          },
        },
      ],
    });
    await alert.present();
  }

  async startVideo() {
    const id = this.conversationId();
    if (!id) return;
    this.api.createRoomLink(id).subscribe({
      next: (r) => {
        if (r?.roomName) {
          void this.router.navigate(['/conference/room', r.roomName], {
            queryParams: { chat: id },
          });
        }
      },
    });
  }

  onVideoFromHeaderMenu(): void {
    void this.addFriendPopover?.dismiss();
    void this.startVideo();
  }

  back() {
    this.router.navigate(['/chat/tabs/chats']);
  }

  private async toastProfileNeedsUsername(): Promise<void> {
    const t = await this.toastCtrl.create({
      message: 'У пользователя не указан никнейм — профиль недоступен',
      duration: 2200,
      color: 'medium',
    });
    await t.present();
  }

  /** Экран «Информация» по никнейму (в правой колонке shell, список чатов слева). */
  openUserProfileByUsername(username: string): void {
    if (this.selectionMode()) return;
    const u = username.trim();
    if (!u) return;
    const conv =
      this.route.snapshot.paramMap.get('conversationId')?.trim() || this.conversationId().trim() || null;
    this.profileReturn.stash(conv);
    const parent = this.route.parent;
    if (parent) {
      void this.router.navigate(['user', u], { relativeTo: parent });
    } else {
      void this.router.navigate(['/chat/tabs/chats/user', u]);
    }
  }

  /** Клик по участнику группы (и др.): открыть профиль, если известен @username. */
  openUserProfileFromSender(senderId: string, ev?: Event): void {
    ev?.stopPropagation();
    if (this.selectionMode()) return;
    if (senderId === this.currentUserId()) return;
    const username = this.participantsMap().get(senderId)?.username ?? null;
    if (!username) {
      void this.toastProfileNeedsUsername();
      return;
    }
    this.openUserProfileByUsername(username);
  }

  openUserProfileFromReader(r: MessageReader): void {
    if (this.selectionMode()) return;
    if (r.username) {
      this.closeReadersModal();
      this.openUserProfileByUsername(r.username);
    } else {
      void this.toastProfileNeedsUsername();
    }
  }

  openGroupInfo(groupId: string) {
    if (this.selectionMode()) return;
    const id = groupId.trim();
    if (!id) return;
    this.addFriendPopover?.dismiss();
    void this.router.navigate(['/chat/tabs/groups', id]);
  }

  async renameGroup() {
    const gId = this.groupId();
    const currentName = this.groupName() ?? '';
    this.addFriendPopover?.dismiss();
    if (!gId) return;
    const alert = await this.alertCtrl.create({
      header: 'Переименовать группу',
      inputs: [
        {
          name: 'name',
          type: 'text',
          placeholder: 'Название группы',
          value: currentName,
        },
      ],
      buttons: [
        { text: 'Отмена', role: 'cancel' },
        {
          text: 'Сохранить',
          handler: (data) => {
            const name = (data?.name ?? '').trim();
            if (!name) return;
            this.api.updateGroupName(gId, name).subscribe({
              next: () => {
                this.groupName.set(name);
                this.toastCtrl.create({ message: 'Группа переименована', duration: 1500, color: 'success' }).then((t) => t.present());
              },
              error: async () => {
                const t = await this.toastCtrl.create({ message: 'Не удалось переименовать', color: 'danger', duration: 2000 });
                await t.present();
              },
            });
          },
        },
      ],
    });
    await alert.present();
  }

  openAddMember() {
    this.addFriendPopover?.dismiss();
    this.addMemberModalOpen.set(true);
    this.api.listFriends().subscribe({
      next: (list) => this.addMemberFriends.set(list ?? []),
      error: () => this.addMemberFriends.set([]),
    });
  }

  async confirmLeaveGroup() {
    const gId = this.groupId();
    const uid = this.currentUserId();
    if (!gId || !uid) return;
    this.addFriendPopover?.dismiss();
    const lastMember = this.participantsMap().size <= 1;
    const alert = await this.alertCtrl.create({
      header: 'Покинуть группу?',
      message: lastMember
        ? 'Вы единственный участник: в группе больше никого нет. После выхода группа будет удалена вместе со всей перепиской.'
        : 'Вы перестанете видеть переписку этой группы.',
      buttons: [
        { text: 'Отмена', role: 'cancel' },
        {
          text: 'Покинуть',
          role: 'destructive',
          handler: () => {
            this.api.removeGroupMember(gId, uid).subscribe({
              next: (res) => {
                this.back();
                const msg =
                  res?.groupDeleted === true ? 'Группа удалена' : 'Вы вышли из группы';
                this.toastCtrl
                  .create({ message: msg, duration: 1500, color: 'success' })
                  .then((t) => t.present());
              },
              error: async () => {
                const t = await this.toastCtrl.create({
                  message: 'Не удалось покинуть группу',
                  color: 'danger',
                  duration: 2000,
                });
                await t.present();
              },
            });
          },
        },
      ],
    });
    await alert.present();
  }

  async confirmDeleteGroup() {
    const gId = this.groupId();
    if (!gId || !this.isGroupAdmin()) return;
    this.addFriendPopover?.dismiss();
    const name = this.groupName() ?? 'Группа';
    const alert = await this.alertCtrl.create({
      header: 'Удалить группу?',
      message: `Группа «${name}» и вся переписка будут удалены для всех участников.`,
      buttons: [
        { text: 'Отмена', role: 'cancel' },
        {
          text: 'Удалить',
          role: 'destructive',
          handler: () => {
            this.api.deleteGroup(gId).subscribe({
              next: () => {
                this.back();
                this.toastCtrl
                  .create({ message: 'Группа удалена', duration: 1500, color: 'success' })
                  .then((t) => t.present());
              },
              error: async () => {
                const t = await this.toastCtrl.create({
                  message: 'Не удалось удалить группу',
                  color: 'danger',
                  duration: 2000,
                });
                await t.present();
              },
            });
          },
        },
      ],
    });
    await alert.present();
  }

  addFriendToGroup(friendId: string) {
    const gId = this.groupId();
    if (!gId) return;
    this.addingMemberUserId.set(friendId);
    this.api.addGroupMember(gId, friendId).subscribe({
      next: () => {
        this.load();
        this.addMemberFriends.update((list) => list.filter((f) => f.id !== friendId));
        this.toastCtrl.create({ message: 'Участник добавлен', duration: 1500, color: 'success' }).then((t) => t.present());
      },
      error: async () => {
        this.addingMemberUserId.set(null);
        const t = await this.toastCtrl.create({ message: 'Не удалось добавить', color: 'danger', duration: 2000 });
        await t.present();
      },
      complete: () => this.addingMemberUserId.set(null),
    });
  }

  requestFriendFromChat(friendId: string) {
    if (this.directBlockStatus() !== 'none') {
      void this.toastCtrl
        .create({ message: 'Недоступно при блокировке', duration: 2000, color: 'medium' })
        .then((t) => t.present());
      return;
    }
    this.api.requestFriend(friendId).subscribe({
      next: async () => {
        await this.addFriendPopover?.dismiss();
        this.refreshConversationMeta();
        const toast = await this.toastCtrl.create({
          message: 'Заявка отправлена',
          duration: 1600,
          color: 'success',
        });
        await toast.present();
      },
      error: async (e) => {
        const msg =
          (e as { error?: { message?: string } })?.error?.message || 'Не удалось отправить заявку';
        const toast = await this.toastCtrl.create({ message: msg, duration: 2000, color: 'danger' });
        await toast.present();
      },
    });
  }

  revokeFriendRequestFromChat(friendId: string): void {
    this.api.revokeFriendRequest(friendId).subscribe({
      next: async () => {
        await this.addFriendPopover?.dismiss();
        this.refreshConversationMeta();
        const t = await this.toastCtrl.create({
          message: 'Заявка отозвана',
          duration: 1600,
          color: 'success',
        });
        await t.present();
      },
      error: async (e) => {
        const msg =
          (e as { error?: { message?: string } })?.error?.message || 'Не удалось отозвать заявку';
        const t = await this.toastCtrl.create({ message: msg, duration: 2200, color: 'danger' });
        await t.present();
      },
    });
  }

  acceptFriendRequestFromChat(friendId: string): void {
    this.api.acceptFriend(friendId).subscribe({
      next: async () => {
        await this.addFriendPopover?.dismiss();
        this.refreshConversationMeta();
        this.api.listFriends().subscribe({
          next: (friends) => this.friendIds.set(new Set((friends ?? []).map((f) => f.id))),
        });
        const t = await this.toastCtrl.create({
          message: 'Заявка принята',
          duration: 1600,
          color: 'success',
        });
        await t.present();
      },
      error: async (e) => {
        const msg =
          (e as { error?: { message?: string } })?.error?.message || 'Не удалось принять заявку';
        const t = await this.toastCtrl.create({ message: msg, duration: 2200, color: 'danger' });
        await t.present();
      },
    });
  }

  declineFriendRequestFromChat(friendId: string): void {
    this.api.declineFriendRequest(friendId).subscribe({
      next: async () => {
        await this.addFriendPopover?.dismiss();
        this.refreshConversationMeta();
        const t = await this.toastCtrl.create({
          message: 'Заявка отклонена',
          duration: 1600,
          color: 'medium',
        });
        await t.present();
      },
      error: async (e) => {
        const msg =
          (e as { error?: { message?: string } })?.error?.message || 'Не удалось отклонить';
        const t = await this.toastCtrl.create({ message: msg, duration: 2200, color: 'danger' });
        await t.present();
      },
    });
  }

  async removeFriendFromChat(friendId: string) {
    const alert = await this.alertCtrl.create({
      header: 'Удалить из контактов?',
      message: `Вы уверены, что хотите удалить ${this.title()} из контактов?`,
      buttons: [
        { text: 'Отмена', role: 'cancel' },
        {
          text: 'Удалить',
          role: 'destructive',
          handler: () => this.doRemoveFriend(friendId),
        },
      ],
    });
    await alert.present();
  }

  private doRemoveFriend(friendId: string) {
    this.api.removeFriend(friendId).subscribe({
      next: async () => {
        await this.addFriendPopover?.dismiss();
        const toast = await this.toastCtrl.create({
          message: 'Удалено из контактов',
          duration: 1600,
          color: 'success',
        });
        await toast.present();
        this.friendIds.update((s) => {
          const next = new Set(s);
          next.delete(friendId);
          return next;
        });
      },
      error: async (e) => {
        const msg =
          (e as { error?: { message?: string } })?.error?.message || 'Не удалось удалить из контактов';
        const toast = await this.toastCtrl.create({ message: msg, duration: 2000, color: 'danger' });
        await toast.present();
      },
    });
  }
}
