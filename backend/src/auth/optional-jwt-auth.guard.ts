import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import type { JwtPayload } from './jwt-auth.guard';

/**
 * Если есть валидный Bearer — кладёт `user` в request; иначе пропускает без авторизации.
 */
@Injectable()
export class OptionalJwtAuthGuard implements CanActivate {
  constructor(private readonly jwtService: JwtService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const authorization = request.headers?.authorization;
    const bearer = authorization?.startsWith('Bearer ')
      ? authorization.slice(7)
      : null;
    if (!bearer) return true;
    try {
      const payload = this.jwtService.verify<JwtPayload>(bearer);
      if (payload?.sub) {
        (request as Request & { user?: JwtPayload }).user = payload;
      }
    } catch {
      // игнорируем невалидный токен — ведём себя как аноним
    }
    return true;
  }
}
