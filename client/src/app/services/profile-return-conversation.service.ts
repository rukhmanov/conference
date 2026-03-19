import { Injectable } from '@angular/core';

/** ID диалога до перехода на профиль (query с Ionic может теряться). */
@Injectable({ providedIn: 'root' })
export class ProfileReturnConversationService {
  private stashed: string | null = null;

  stash(id: string | null | undefined): void {
    const v = id?.trim() ?? '';
    this.stashed = v || null;
  }

  peek(): string | null {
    return this.stashed;
  }

  clear(): void {
    this.stashed = null;
  }
}
