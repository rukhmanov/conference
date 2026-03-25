import {
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Query,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { AuthService } from './auth.service';

class TokenDto {
  code: string;
  redirectUri: string;
}

class UserInfoDto {
  accessToken: string;
}

class RefreshDto {
  refreshToken: string;
}

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {}

  @Post('google/token')
  async googleToken(
    @Body() dto: TokenDto,
  ): Promise<{ access_token: string; refresh_token?: string }> {
    const code = dto?.code?.trim();
    const redirectUri = dto?.redirectUri?.trim();
    if (!code || !redirectUri) {
      throw new UnauthorizedException('code and redirectUri are required');
    }
    const tokens = await this.auth.exchangeCodeForToken(code, redirectUri);
    return {
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
    };
  }

  @Post('google/userinfo')
  async googleUserInfo(@Body() dto: UserInfoDto): Promise<{
    jwtToken: string;
    id: string;
    email: string;
    name?: string;
    given_name?: string;
    family_name?: string;
    picture?: string;
    authProvider: string;
    roleId?: string;
    role?: { id: string; name: string };
    isActive?: boolean;
    photos?: string[];
  }> {
    const accessToken = dto?.accessToken?.trim();
    if (!accessToken) {
      throw new UnauthorizedException('accessToken is required');
    }
    const user = await this.auth.getGoogleUserInfo(accessToken);
    const jwtToken = this.auth.issueJwt({
      sub: user.id,
      email: user.email,
      authProvider: 'google',
      name: user.name,
      picture: user.picture,
    });
    const photos = user.picture ? [user.picture] : [];
    return {
      jwtToken,
      id: user.id,
      email: user.email,
      name: user.name,
      given_name: user.given_name,
      family_name: user.family_name,
      picture: user.picture,
      authProvider: 'google',
      isActive: true,
      photos,
    };
  }

  @Get('google/mobile-callback')
  async googleMobileCallback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Res() res: Response,
  ): Promise<void> {
    const appPublicUrl =
      this.config.get<string>('PUBLIC_APP_URL')?.trim()?.replace(/\/$/, '') ||
      this.config.get<string>('BACKEND_URL')?.trim()?.replace(/\/$/, '') ||
      `http://localhost:${this.config.get('PORT') ?? 3000}`;
    const bridgePath = '/auth/mobile-google-bridge';
    const backendUrl =
      this.config.get<string>('BACKEND_URL')?.trim() ||
      this.config.get<string>('PUBLIC_APP_URL')?.trim() ||
      `http://localhost:${this.config.get('PORT') ?? 3000}`;
    const redirectUri = `${backendUrl.replace(/\/$/, '')}/api/auth/google/mobile-callback`;
    try {
      if (!code) {
        return res.redirect(
          `${appPublicUrl}${bridgePath}?error=${encodeURIComponent('Authorization code is missing')}`,
        );
      }
      const tokens = await this.auth.exchangeCodeForToken(code, redirectUri);
      const user = await this.auth.getGoogleUserInfo(tokens.access_token);
      const jwtToken = this.auth.issueJwt({
        sub: user.id,
        email: user.email,
        authProvider: 'google',
        name: user.name,
        picture: user.picture,
      });
      res.redirect(
        `${appPublicUrl}${bridgePath}?token=${encodeURIComponent(jwtToken)}&state=${encodeURIComponent(state || '')}`,
      );
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'authentication_failed';
      res.redirect(
        `${appPublicUrl}${bridgePath}?error=${encodeURIComponent(message)}`,
      );
    }
  }

  @Post('google/refresh')
  async googleRefresh(
    @Body() dto: RefreshDto,
  ): Promise<{ access_token: string; refresh_token?: string }> {
    const refreshToken = dto?.refreshToken?.trim();
    if (!refreshToken) {
      throw new UnauthorizedException('refreshToken is required');
    }
    return this.auth.refreshGoogleToken(refreshToken);
  }

  @Post('yandex/token')
  async yandexToken(
    @Body() dto: TokenDto,
  ): Promise<{ access_token: string; refresh_token?: string }> {
    const code = dto?.code?.trim();
    const redirectUri = dto?.redirectUri?.trim();
    if (!code || !redirectUri) {
      throw new UnauthorizedException('code and redirectUri are required');
    }
    const tokens = await this.auth.exchangeYandexCodeForToken(
      code,
      redirectUri,
    );
    return {
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
    };
  }

  @Post('yandex/userinfo')
  async yandexUserInfo(@Body() dto: UserInfoDto): Promise<{
    jwtToken: string;
    id: string;
    default_email: string;
    first_name: string;
    last_name: string;
    display_name: string;
    default_avatar_id?: string;
    real_name: string;
    login: string;
    authProvider: string;
    roleId?: string;
    role?: { id: string; name: string };
    isActive?: boolean;
    photos?: string[];
  }> {
    const accessToken = dto?.accessToken?.trim();
    if (!accessToken) {
      throw new UnauthorizedException('accessToken is required');
    }
    const user = await this.auth.getYandexUserInfo(accessToken);
    const avatarUrl =
      user.default_avatar_id && !user.is_avatar_empty
        ? AuthService.yandexAvatarUrl(user.default_avatar_id)
        : undefined;
    const displayName =
      user.display_name ||
      user.real_name ||
      [user.first_name, user.last_name].filter(Boolean).join(' ') ||
      user.login;
    const jwtToken = this.auth.issueJwt({
      sub: user.id,
      email: user.default_email,
      authProvider: 'yandex',
      name: displayName,
      picture: avatarUrl,
    });
    const photos = avatarUrl ? [avatarUrl] : [];
    return {
      jwtToken,
      id: user.id,
      default_email: user.default_email,
      first_name: user.first_name || '',
      last_name: user.last_name || '',
      display_name: displayName,
      default_avatar_id: user.default_avatar_id,
      real_name: user.real_name || displayName,
      login: user.login || user.default_email?.split('@')[0] || '',
      authProvider: 'yandex',
      isActive: true,
      photos,
    };
  }

  @Post('yandex/refresh')
  async yandexRefresh(
    @Body() dto: RefreshDto,
  ): Promise<{ access_token: string; refresh_token?: string }> {
    const refreshToken = dto?.refreshToken?.trim();
    if (!refreshToken) {
      throw new UnauthorizedException('refreshToken is required');
    }
    return this.auth.refreshYandexToken(refreshToken);
  }

  @Get('me')
  async me(@Headers('authorization') authorization?: string): Promise<{
    id: string;
    email: string;
    authProvider: string;
    displayName?: string;
    firstName?: string;
    lastName?: string;
    avatar?: string;
    isActive?: boolean;
    photos?: string[];
    roleId?: string;
    role?: { id: string; name: string };
  }> {
    const bearer = authorization?.startsWith('Bearer ')
      ? authorization.slice(7)
      : null;
    if (!bearer) {
      throw new UnauthorizedException('Authorization header required');
    }
    const payload = this.auth.verifyJwt(bearer);
    if (
      payload.authProvider !== 'google' &&
      payload.authProvider !== 'yandex'
    ) {
      throw new UnauthorizedException('Invalid token');
    }
    const nameParts = payload.name?.trim().split(/\s+/) ?? [];
    const firstName = nameParts[0];
    const lastName = nameParts.slice(1).join(' ') || undefined;
    return {
      id: payload.sub,
      email: payload.email,
      authProvider: payload.authProvider,
      displayName: payload.name,
      firstName: firstName || undefined,
      lastName: lastName || undefined,
      avatar: payload.picture,
      isActive: true,
      photos: payload.picture ? [payload.picture] : [],
    };
  }
}
