import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';

export interface JwtPayload {
  sub: string;
  email: string;
  authProvider: string;
  name?: string;
  picture?: string;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwtService: JwtService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const authorization = request.headers?.authorization;
    const bearer = authorization?.startsWith('Bearer ')
      ? authorization.slice(7)
      : null;
    if (!bearer) {
      throw new UnauthorizedException('Authorization header required');
    }
    try {
      const payload = this.jwtService.verify<JwtPayload>(bearer);
      if (!payload?.sub) {
        throw new UnauthorizedException('Invalid token');
      }
      (request as Request & { user: JwtPayload }).user = payload;
      return true;
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
  }
}
