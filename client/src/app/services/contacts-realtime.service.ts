import { Injectable, signal } from '@angular/core';
import { Subject } from 'rxjs';
import type { FriendshipRelation } from './chat-api.service';

/** Payload события `contacts:sync` с сервера (socket.io). */
export interface ContactsSyncPayload {
  incomingPendingCount: number;
  outgoingPendingCount: number;
  peerUserId?: string | null;
  relationWithPeer?: FriendshipRelation | null;
}

function parseRelation(raw: unknown): FriendshipRelation | null {
  if (
    raw === 'none' ||
    raw === 'accepted' ||
    raw === 'pending_sent' ||
    raw === 'pending_received'
  ) {
    return raw;
  }
  return null;
}

@Injectable({ providedIn: 'root' })
export class ContactsRealtimeService {
  private readonly incomingPendingCountState = signal(0);
  private readonly outgoingPendingCountState = signal(0);
  /** Актуальная связь с пользователем после последнего sync по этой паре. */
  private readonly relationByPeerIdState = signal<Map<string, FriendshipRelation>>(new Map());

  private readonly contactsSyncSubject = new Subject<ContactsSyncPayload>();
  /** Любое событие синхронизации контактов (для перезагрузки списков). */
  readonly contactsSync$ = this.contactsSyncSubject.asObservable();

  readonly incomingPendingCount = this.incomingPendingCountState.asReadonly();
  readonly outgoingPendingCount = this.outgoingPendingCountState.asReadonly();

  applyContactsSyncPayload(raw: unknown): void {
    const p = raw as Record<string, unknown> | null;
    if (!p || typeof p !== 'object') return;

    const inc = p['incomingPendingCount'];
    const out = p['outgoingPendingCount'];
    if (typeof inc === 'number' && Number.isFinite(inc)) {
      this.incomingPendingCountState.set(Math.max(0, Math.floor(inc)));
    }
    if (typeof out === 'number' && Number.isFinite(out)) {
      this.outgoingPendingCountState.set(Math.max(0, Math.floor(out)));
    }

    const peerRaw = p['peerUserId'];
    const peerUserId = typeof peerRaw === 'string' && peerRaw ? peerRaw : null;
    const rel = parseRelation(p['relationWithPeer']);
    if (peerUserId && rel !== null) {
      const next = new Map(this.relationByPeerIdState());
      next.set(peerUserId, rel);
      this.relationByPeerIdState.set(next);
    }

    this.contactsSyncSubject.next({
      incomingPendingCount: this.incomingPendingCountState(),
      outgoingPendingCount: this.outgoingPendingCountState(),
      peerUserId,
      relationWithPeer: peerUserId && rel !== null ? rel : undefined,
    });
  }

  /** После HTTP-загрузки страницы контактов (до или вместо сокета). */
  seedPendingCountsFromHttp(incoming: number, outgoing: number): void {
    this.incomingPendingCountState.set(Math.max(0, Math.floor(incoming)));
    this.outgoingPendingCountState.set(Math.max(0, Math.floor(outgoing)));
  }

  relationWithPeer(peerId: string): FriendshipRelation | undefined {
    return this.relationByPeerIdState().get(peerId);
  }

  reset(): void {
    this.incomingPendingCountState.set(0);
    this.outgoingPendingCountState.set(0);
    this.relationByPeerIdState.set(new Map());
  }
}
