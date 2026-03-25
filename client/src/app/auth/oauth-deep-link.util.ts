/**
 * Параметры query для custom scheme (dialogium://…), как в Parsifal:
 * иногда `new URL(customScheme)` ведёт себя непредсказуемо — дублируем ручной разбор.
 */
export function parseOAuthDeepLinkParams(url: string): URLSearchParams {
  try {
    return new URL(url).searchParams;
  } catch {
    const match = url.match(/^[^:]+:\/\/[^?]*\?(.+)$/);
    if (match) {
      return new URLSearchParams(match[1]);
    }
    const q = url.indexOf('?');
    if (q !== -1) {
      return new URLSearchParams(url.slice(q + 1));
    }
    return new URLSearchParams();
  }
}
