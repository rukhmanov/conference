import { HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError, from } from 'rxjs';
import { environment } from '../../environments/environment';
import { AuthService } from './auth.service';

let isRefreshing = false;

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const authService = inject(AuthService);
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

  if (authToken && (isAuthApi || isChatApi)) {
    return next(addAuthHeader(req)).pipe(
      catchError((err) => (err instanceof HttpErrorResponse ? handle401(err, req) : throwError(() => err)))
    );
  }
  return next(req).pipe(
    catchError((err) => (err instanceof HttpErrorResponse ? handle401(err, req) : throwError(() => err)))
  );
};
