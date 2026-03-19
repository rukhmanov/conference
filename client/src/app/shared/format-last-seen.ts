/** Подпись «был(а) в сети …» для шапки чата и экрана профиля (как в Telegram). */
export function formatChatLastSeen(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffMs = now.getTime() - d.getTime();
  if (diffMs < 45_000) return 'только что';
  if (diffMs < 3600_000) {
    const m = Math.max(1, Math.floor(diffMs / 60_000));
    return `${m} мин. назад`;
  }
  if (diffMs < 24 * 3600_000) {
    const h = Math.max(1, Math.floor(diffMs / 3600_000));
    return `${h} ч. назад`;
  }
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfD = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (startOfD.getTime() === startOfToday.getTime()) {
    return `сегодня в ${d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
  }
  const yesterday = new Date(startOfToday);
  yesterday.setDate(yesterday.getDate() - 1);
  if (startOfD.getTime() === yesterday.getTime()) {
    return `вчера в ${d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
  }
  return d.toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}
