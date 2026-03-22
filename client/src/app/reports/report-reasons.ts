/** Коды новых причин совпадают с бэкендом (`ALLOWED_REASONS` в report.service). */
export const REPORT_REASON_OPTIONS: { value: string; label: string }[] = [
  { value: 'spam', label: 'Спам' },
  { value: 'fake', label: 'Fake' },
  { value: 'violence', label: 'Насилие' },
  { value: 'pornography', label: 'Порнография' },
  { value: 'child_pornography', label: 'Детская порнография' },
  { value: 'copyright', label: 'Авторские права' },
  { value: 'personal_data', label: 'Личные данные' },
  { value: 'drugs', label: 'Наркотики' },
  { value: 'other', label: 'Другое' },
];

/** Подписи к старым кодам (жалобы до смены списка). */
const LEGACY_REPORT_REASON_LABELS: Record<string, string> = {
  harassment: 'Домогательства или буллинг',
  hate_or_discrimination: 'Ненависть или дискриминация',
  sexual_or_nsfw: 'Сексуальный контент / откровенные материалы',
  violence_or_danger: 'Насилие, угрозы или опасность',
  impersonation: 'Выдача себя за другого',
  scam_or_fraud: 'Мошенничество или обман',
};

export function reportReasonLabel(code: string): string {
  return (
    REPORT_REASON_OPTIONS.find((o) => o.value === code)?.label ??
    LEGACY_REPORT_REASON_LABELS[code] ??
    code
  );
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
