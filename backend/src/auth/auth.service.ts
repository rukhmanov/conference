import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';
const YANDEX_TOKEN_URL = 'https://oauth.yandex.ru/token';
const YANDEX_USERINFO_URL = 'https://login.yandex.ru/info';

interface GoogleTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  scope?: string;
}

interface GoogleUserInfo {
  id: string;
  email: string;
  name?: string;
  given_name?: string;
  family_name?: string;
  picture?: string;
  verified_email?: boolean;
  locale?: string;
}

interface YandexTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
}

interface YandexUserInfo {
  id: string;
  login: string;
  default_email: string;
  display_name?: string;
  real_name?: string;
  first_name?: string;
  last_name?: string;
  default_avatar_id?: string;
  is_avatar_empty?: boolean;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly config: ConfigService,
    private readonly jwt: JwtService,
  ) {}

  private get clientId(): string {
    return this.config.get<string>('GOOGLE_CLIENT_ID') ?? '';
  }

  private get clientSecret(): string {
    return this.config.get<string>('GOOGLE_CLIENT_SECRET') ?? '';
  }

  private get yandexClientId(): string {
    return this.config.get<string>('YANDEX_CLIENT_ID') ?? '';
  }

  private get yandexClientSecret(): string {
    return this.config.get<string>('YANDEX_CLIENT_SECRET') ?? '';
  }

  private ensureGoogleConfig(): void {
    if (!this.clientId || !this.clientSecret) {
      throw new BadRequestException(
        'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set in backend/.env. Restart the backend after editing.',
      );
    }
  }

  private ensureYandexConfig(): void {
    if (!this.yandexClientId || !this.yandexClientSecret) {
      throw new UnauthorizedException(
        'YANDEX_CLIENT_ID and YANDEX_CLIENT_SECRET must be set in .env for Yandex OAuth',
      );
    }
  }

  async exchangeCodeForToken(
    code: string,
    redirectUri: string,
  ): Promise<GoogleTokenResponse> {
    this.ensureGoogleConfig();
    const body = new URLSearchParams({
      code,
      client_id: this.clientId,
      client_secret: this.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    });
    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      const errText = await res.text();
      let message = 'Google token exchange failed';
      try {
        const errJson = JSON.parse(errText);
        message = errJson.error_description || errJson.error || errText;
      } catch {
        if (errText) message = errText;
      }
      throw new UnauthorizedException(message);
    }
    return res.json();
  }

  async getGoogleUserInfo(accessToken: string): Promise<GoogleUserInfo> {
    const res = await fetch(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      const err = await res.text();
      throw new UnauthorizedException(err || 'Failed to get Google user info');
    }
    return res.json();
  }

  async refreshGoogleToken(
    refreshToken: string,
  ): Promise<{ access_token: string; refresh_token?: string }> {
    this.ensureGoogleConfig();
    const body = new URLSearchParams({
      client_id: this.clientId,
      client_secret: this.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });
    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new UnauthorizedException(err || 'Google token refresh failed');
    }
    const data = await res.json();
    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token ?? refreshToken,
    };
  }

  private readonly logger = new Logger(AuthService.name);

  async exchangeYandexCodeForToken(
    code: string,
    redirectUri: string,
  ): Promise<YandexTokenResponse> {
    this.ensureYandexConfig();
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: this.yandexClientId,
      client_secret: this.yandexClientSecret,
      redirect_uri: redirectUri,
    });
    const res = await fetch(YANDEX_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      const err = await res.text();
      this.logger.warn(
        `Yandex token exchange failed: status=${res.status} body=${err} redirect_uri=${redirectUri}`,
      );
      throw new UnauthorizedException(err || 'Yandex token exchange failed');
    }
    return res.json();
  }

  async getYandexUserInfo(accessToken: string): Promise<YandexUserInfo> {
    const res = await fetch(YANDEX_USERINFO_URL, {
      headers: { Authorization: `OAuth ${accessToken}` },
    });
    if (!res.ok) {
      const err = await res.text();
      throw new UnauthorizedException(err || 'Failed to get Yandex user info');
    }
    return res.json();
  }

  async refreshYandexToken(
    refreshToken: string,
  ): Promise<{ access_token: string; refresh_token?: string }> {
    this.ensureYandexConfig();
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: this.yandexClientId,
      client_secret: this.yandexClientSecret,
    });
    const res = await fetch(YANDEX_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new UnauthorizedException(err || 'Yandex token refresh failed');
    }
    const data = await res.json();
    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token ?? refreshToken,
    };
  }

  static yandexAvatarUrl(avatarId: string): string {
    if (!avatarId || avatarId.startsWith('http')) return avatarId;
    return `https://avatars.yandex.net/get-yapic/${avatarId}/islands-200`;
  }

  issueJwt(payload: {
    sub: string;
    email: string;
    authProvider: string;
    name?: string;
    picture?: string;
  }): string {
    return this.jwt.sign(payload, { expiresIn: '7d' });
  }

  verifyJwt(token: string): {
    sub: string;
    email: string;
    authProvider: string;
    name?: string;
    picture?: string;
  } {
    return this.jwt.verify(token);
  }
}
