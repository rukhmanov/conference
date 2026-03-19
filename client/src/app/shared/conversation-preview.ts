/** Превью последнего сообщения в списке чатов / ответе: текст или подпись для медиа. */

export type ConversationPreviewLastMessage = {
  content?: string | null;
  attachments?: { type: 'image' | 'video' | 'voice' }[] | null;
} | null;

export function conversationListPreviewText(
  last: ConversationPreviewLastMessage | undefined,
  emptyLabel: string,
): string {
  if (!last) return emptyLabel;
  if (last.content != null && String(last.content).trim()) return String(last.content).trim();
  const atts = last.attachments;
  if (atts?.length) {
    if (atts.some((a) => a.type === 'voice')) return 'Голосовое сообщение';
    const imgCount = atts.filter((a) => a.type === 'image').length;
    if (imgCount > 0) return imgCount > 1 ? `Фото (${imgCount})` : 'Фото';
    const vidCount = atts.filter((a) => a.type === 'video').length;
    if (vidCount > 0) return vidCount > 1 ? `Видео (${vidCount})` : 'Видео';
    return 'Медиа';
  }
  return 'Сообщение';
}

/** Иконка только для «только медиа без текста». */
export function conversationListPreviewIcon(last: ConversationPreviewLastMessage | undefined): string | null {
  if (!last) return null;
  if (last.content != null && String(last.content).trim()) return null;
  const atts = last.attachments;
  if (!atts?.length) return null;
  if (atts.some((a) => a.type === 'voice')) return 'mic-outline';
  if (atts.some((a) => a.type === 'image')) return 'image-outline';
  if (atts.some((a) => a.type === 'video')) return 'videocam-outline';
  return 'attach-outline';
}
