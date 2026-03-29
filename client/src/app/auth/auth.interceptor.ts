import { HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError, from } from 'rxjs';
import { environment } from '../../environments/environment';
import { AuthService } from './auth.service';
import { LocalAuthService } from './local-auth.service';
import { ChatSocketService } from '../services/chat-socket.service';
import { ConversationListStoreService } from '../services/conversation-list-store.service';
import { ContactsDataStoreService } from '../services/contacts-data-store.service';
import { ChatThreadCacheService } from '../chat/chat-thread-cache.service';
import { ChatDraftLocalStorageService } from '../services/chat-draft-local-storage.service';
import { ChatAttachmentMediaCacheService } from '../services/chat-attachment-media-cache.service';
import { clearChatSessionOwnerUserId, readChatSessionOwnerUserId } from '../chat/chat-session-storage';

let isRefreshing = false;

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const authService = inject(AuthService);
  const localAuth = inject(LocalAuthService);
  const authToken = localStorage.getItem('auth_token');
  const isAuthApi = req.url.startsWith(environment.authApiUrl);
  const isChatApi = req.url.startsWith(environment.apiUrl);

  const addAuthHeader = (request: typeof req) => {
    if (!authToken) return request;
    return request.clone({
      setHeaders: { Authorization: `Bearer ${authToken}` },
    });
  };

  const handle401 = (error: HttpErrorResponse, originalReq: typeof req) => {
    if (error.error?.message?.includes('заблокирован')) {
      const uid = readChatSessionOwnerUserId();
      inject(ChatSocketService).connect(null);
      inject(ChatThreadCacheService).clear(uid);
      inject(ConversationListStoreService).clear(uid);
      inject(ContactsDataStoreService).clear(uid);
      inject(ChatDraftLocalStorageService).clearAll();
      if (uid) void inject(ChatAttachmentMediaCacheService).clearForUser(uid);
      clearChatSessionOwnerUserId();
      localStorage.removeItem('auth_token');
      localStorage.removeItem('refresh_token');
      localStorage.removeItem('current_user');
      return throwError(() => error);
    }
    if (error.status !== 401 || !isAuthApi) return throwError(() => error);

    if (isRefreshing) {
      return from(authService.tryRefreshToken()).pipe(
        switchMap(() => {
          const newToken = localStorage.getItem('auth_token');
          const cloned = originalReq.clone({
            setHeaders: newToken ? { Authorization: `Bearer ${newToken}` } : {},
          });
          return next(cloned);
        }),
        catchError(() => throwError(() => error))
      );
    }
    isRefreshing = true;
    return from(authService.tryRefreshToken()).pipe(
      switchMap((refreshed) => {
        isRefreshing = false;
        if (refreshed) {
          const newToken = localStorage.getItem('auth_token');
          return next(originalReq.clone({
            setHeaders: newToken ? { Authorization: `Bearer ${newToken}` } : {},
          }));
        }
        return throwError(() => error);
      }),
      catchError((e) => {
        isRefreshing = false;
        return throwError(() => e);
      })
    );
  };

  /** Для чат-API достаточно auth_token в storage: OAuth/local user ещё может не быть в памяти после F5. Гость с X-Skip-Auth — без заголовка. */
  const shouldAddAuth = !!authToken && (isAuthApi || isChatApi);

  // Явный запрос без авторизации (например, «войти в комнату как гость»)
  const skipAuth = req.headers.has('X-Skip-Auth');
  if (skipAuth) {
    const reqWithoutHeader = req.clone({ headers: req.headers.delete('X-Skip-Auth') });
    return next(reqWithoutHeader).pipe(
      catchError((err) => (err instanceof HttpErrorResponse ? handle401(err, req) : throwError(() => err)))
    );
  }

  if (shouldAddAuth) {
    return next(addAuthHeader(req)).pipe(
      catchError((err) => (err instanceof HttpErrorResponse ? handle401(err, req) : throwError(() => err)))
    );
  }
  return next(req).pipe(
    catchError((err) => (err instanceof HttpErrorResponse ? handle401(err, req) : throwError(() => err)))
  );
};
