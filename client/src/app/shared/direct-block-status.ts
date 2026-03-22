/** Синхронно с `backend/src/chat/block-status.util.ts`. */

export type DirectBlockStatus =
  | 'none'
  | 'i_blocked'
  | 'blocked_by_them'
  | 'mutual_blocked';

export function peerRestrictsViewerInDirect(
  st: DirectBlockStatus | null | undefined,
): boolean {
  return st === 'blocked_by_them' || st === 'mutual_blocked';
}

export function parseDirectBlockStatus(raw: unknown): DirectBlockStatus | null {
  if (
    raw === 'none' ||
    raw === 'i_blocked' ||
    raw === 'blocked_by_them' ||
    raw === 'mutual_blocked'
  ) {
    return raw;
  }
  return null;
}
