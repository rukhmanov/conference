import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class ConversationListRefreshService {
  private readonly trigger = new Subject<void>();
  readonly listInvalidate$ = this.trigger.asObservable();

  invalidate(): void {
    this.trigger.next();
  }
}
