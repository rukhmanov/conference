import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import type { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import * as multer from 'multer';
import type { JwtPayload } from '../auth/jwt-auth.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { StorageService, StorageUnavailableError } from './storage.service';
import { MediaService } from './media.service';

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
};

@Controller('media')
export class MediaController {
  private readonly logger = new Logger(MediaController.name);

  constructor(
    private readonly storage: StorageService,
    private readonly media: MediaService,
    private readonly jwtService: JwtService,
  ) {}

  @Post('upload')
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: multer.memoryStorage(),
      limits: { fileSize: 100 * 1024 * 1024 },
    }),
  )
  async upload(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Req() req: { user: JwtPayload },
    @Body('conversationId') conversationId?: string,
  ): Promise<{ key: string; url: string; type: 'image' | 'video' }> {
    if (!file?.buffer) {
      throw new BadRequestException('file is required');
    }
    const mime = (file.mimetype || '').toLowerCase();
    const allowed = StorageService.getAllowedMimeTypes();
    if (!allowed.has(mime)) {
      throw new BadRequestException('Invalid file type. Allowed: images (jpeg, png, webp, gif), videos (mp4, webm)');
    }
    const maxSize = StorageService.getMaxSize(mime);
    if (file.size > maxSize) {
      throw new BadRequestException(
        `File too large. Max ${maxSize / 1024 / 1024} MB for this type`,
      );
    }
    const ext = MIME_TO_EXT[mime] ?? 'bin';
    const prefix = conversationId ? `media/${conversationId}` : `media/${req.user.sub}`;
    const key = `${prefix}/${randomUUID()}.${ext}`;

    try {
      await this.storage.upload({
        key,
        body: file.buffer,
        contentType: mime,
      });
    } catch (e) {
      if (e instanceof StorageUnavailableError) {
        throw new ServiceUnavailableException(e.message);
      }
      throw e;
    }

    const url = await this.storage.getUrl(key);
    const type = StorageService.isImage(mime) ? 'image' : 'video';
    return { key, url, type };
  }

  @Get('*key')
  async serve(
    @Param('key') keyParam: string | string[],
    @Req() req: Request,
    @Res() res: Response,
    @Query('token') tokenFromQuery?: string,
  ): Promise<void> {
    try {
      const keyRaw = Array.isArray(keyParam) ? keyParam.join('/') : (keyParam ?? '');
      let key = String(keyRaw).replace(/^\/+/, '');
      try {
        key = decodeURIComponent(key);
      } catch {
        // key stays as-is if decode fails
      }
      const authHeader = req.headers?.authorization;
      const token = authHeader?.startsWith('Bearer ')
        ? authHeader.slice(7)
        : tokenFromQuery ?? null;
      if (!token) {
        res.status(401).end();
        return;
      }
      let userId: string | null = null;
      try {
        const payload = this.jwtService.verify<JwtPayload>(token);
        if (payload?.sub) userId = payload.sub;
      } catch {
        res.status(401).end();
        return;
      }
      if (!userId) {
        res.status(401).end();
        return;
      }
      if (!key) {
        res.status(404).end();
        return;
      }
      const canAccess = await this.media.canUserAccessKey(userId, key);
      if (!canAccess) {
        res.status(404).end();
        return;
      }
      const stream = await this.storage.getStream(key);
      if (!stream?.body) {
        res.status(404).end();
        return;
      }
      if (stream.contentType) {
        res.setHeader('Content-Type', stream.contentType);
      }
      stream.body.pipe(res);
    } catch (err) {
      this.logger.error(`Media serve error: ${err instanceof Error ? err.message : String(err)}`, err instanceof Error ? err.stack : undefined);
      if (!res.headersSent) {
        res.status(500).json({ statusCode: 500, message: 'Internal server error' });
      }
    }
  }
}
