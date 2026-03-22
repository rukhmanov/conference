/**
 * Общая логика статуса блокировки в личке (viewer ↔ other).
 * Держим в одном месте, чтобы список чатов, conversation:get, медиа и сообщения не разъезжались.
 */

export type DirectBlockStatus =
  | 'none'
  | 'i_blocked'
  | 'blocked_by_them'
  | 'mutual_blocked';

/** Минимум полей friendship-строки для разбора статуса. */
export type DirectBlockFriendshipRow = {
  status: string;
  blockedById: string | null;
  mutualBlock: boolean;
};

export function directBlockStatusFromRow(
  row: DirectBlockFriendshipRow | null,
  viewerId: string,
): DirectBlockStatus {
  if (!row || row.status !== 'blocked' || !row.blockedById) return 'none';
  if (row.mutualBlock) return 'mutual_blocked';
  if (row.blockedById === viewerId) return 'i_blocked';
  return 'blocked_by_them';
}

/** Собеседник «закрыл» вам личку: не пишем, не показываем аватар/онлайн с его стороны. */
export function peerRestrictsViewerInDirect(st: DirectBlockStatus): boolean {
  return st === 'blocked_by_them' || st === 'mutual_blocked';
}
