/** Коды причин совпадают с бэкендом (`ContentReportReason`). */
export const REPORT_REASON_OPTIONS: { value: string; label: string }[] = [
  { value: 'spam', label: 'Спам или навязчивая реклама' },
  { value: 'harassment', label: 'Домогательства или буллинг' },
  { value: 'hate_or_discrimination', label: 'Ненависть или дискриминация' },
  { value: 'sexual_or_nsfw', label: 'Сексуальный контент / откровенные материалы' },
  { value: 'violence_or_danger', label: 'Насилие, угрозы или опасность' },
  { value: 'impersonation', label: 'Выдача себя за другого' },
  { value: 'scam_or_fraud', label: 'Мошенничество или обман' },
  { value: 'other', label: 'Другое' },
];

export function reportReasonLabel(code: string): string {
  return REPORT_REASON_OPTIONS.find((o) => o.value === code)?.label ?? code;
}

export function reportStatusLabel(status: string): string {
  switch (status) {
    case 'pending':
      return 'На рассмотрении';
    case 'reviewed':
      return 'Рассмотрено';
    case 'dismissed':
      return 'Закрыто без нарушения';
    default:
      return status;
  }
}
