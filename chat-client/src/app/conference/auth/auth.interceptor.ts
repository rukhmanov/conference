import { HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError, from } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from './auth.service';
import { LocalAuthService } from './local-auth.service';

let isRefreshing = false;

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const authService = inject(AuthService);
  const localAuth = inject(LocalAuthService);
  const authToken = localStorage.getItem('auth_token');
  const isAuthApi = req.url.startsWith(environment.authApiUrl);
  const isChatApi = req.url.startsWith(environment.apiUrl);
  /** Токен к livekit и прочему API прикрепляем только если пользователь реально авторизован в приложении */
  const isLoggedIn = authService.getCurrentUser() !== null || localAuth.getCurrentUser() !== null;

  const addAuthHeader = (request: typeof req) => {
    if (!authToken) return request;
    return request.clone({
      setHeaders: { Authorization: `Bearer ${authToken}` },
    });
  };

  const handle401 = (error: HttpErrorResponse, originalReq: typeof req) => {
    if (error.error?.message?.includes('заблокирован')) {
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

  const shouldAddAuth =
    authToken &&
    (isAuthApi || (isChatApi && isLoggedIn));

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
