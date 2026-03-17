import { Injectable } from '@angular/core';

export interface EmojiItem {
  emoji: string;
  label: string;
  tags: string[];
  group: number;
  subgroup: number;
}

type EmojibaseEntry = {
  emoji?: string;
  label?: string;
  tags?: string[];
  group?: number;
  subgroup?: number;
  type?: number;
};

@Injectable({ providedIn: 'root' })
export class EmojiCatalogService {
  private cached: EmojiItem[] | null = null;
  private loading: Promise<EmojiItem[]> | null = null;

  async load(): Promise<EmojiItem[]> {
    if (this.cached) return this.cached;
    if (this.loading) return this.loading;

    this.loading = import('emojibase-data/en/data.json').then((m: any) => {
      const raw = (m?.default ?? []) as EmojibaseEntry[];
      const items: EmojiItem[] = raw
        .filter((e) => e?.type === 1 && typeof e.emoji === 'string' && !!e.emoji)
        .map((e) => ({
          emoji: e.emoji as string,
          label: (e.label ?? '').toString(),
          tags: Array.isArray(e.tags) ? (e.tags as string[]) : [],
          group: typeof e.group === 'number' ? e.group : -1,
          subgroup: typeof e.subgroup === 'number' ? e.subgroup : -1,
        }));
      this.cached = items;
      return items;
    });

    return this.loading;
  }
}

