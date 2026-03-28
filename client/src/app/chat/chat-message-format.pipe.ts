import { Pipe, PipeTransform } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';

/** Экранирование + переносы строк + неглубокий жирный `**текст**` (без HTML от пользователя). */
@Pipe({ name: 'chatMessageFormat', standalone: true })
export class ChatMessageFormatPipe implements PipeTransform {
  constructor(private readonly sanitizer: DomSanitizer) {}

  transform(value: string | null | undefined): SafeHtml {
    const raw = value ?? '';
    const esc = raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
    const withBold = esc.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    const html = withBold.replace(/\n/g, '<br>');
    return this.sanitizer.bypassSecurityTrustHtml(html);
  }
}
