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
import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import * as multer from 'multer';
import type { JwtPayload } from '../auth/jwt-auth.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  StorageService,
  StorageUnavailableError,
  CHUNK_SIZE,
} from './storage.service';
import { MediaService } from './media.service';
import { ChunkedUploadStore } from './chunked-upload.store';

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  // iOS часто отдаёт audio/mp4 (m4a контейнер)
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/m4a': 'm4a',
};

@Controller('media')
export class MediaController {
  private readonly logger = new Logger(MediaController.name);

  constructor(
    private readonly storage: StorageService,
    private readonly media: MediaService,
    private readonly jwtService: JwtService,
    private readonly chunkedStore: ChunkedUploadStore,
  ) {
    // Отключаем шумные информационные логи (оставляем warn/error).
    this.logger.log = () => {};
    this.logger.debug = () => {};
    this.logger.verbose = () => {};
  }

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
  ): Promise<{ key: string; url: string; type: 'image' | 'video' | 'voice' }> {
    if (!file?.buffer) {
      throw new BadRequestException('file is required');
    }
    const mime = (file.mimetype || '').toLowerCase();
    const allowed = StorageService.getAllowedMimeTypes();
    if (!allowed.has(mime)) {
      throw new BadRequestException(
        'Invalid file type. Allowed: images (jpeg, png, webp, gif), videos (mp4, webm), audio (webm, ogg, m4a/aac)',
      );
    }
    const maxSize = StorageService.getMaxSize(mime);
    if (file.size > maxSize) {
      throw new BadRequestException(
        `File too large. Max ${maxSize / 1024 / 1024} MB for this type`,
      );
    }
    const ext = MIME_TO_EXT[mime] ?? 'bin';
    const prefix = conversationId
      ? `media/${conversationId}`
      : `media/${req.user.sub}`;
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
    const type = StorageService.isImage(mime)
      ? 'image'
      : StorageService.isVideo(mime)
        ? 'video'
        : 'voice';
    return { key, url, type };
  }

  /** Инициализация чанковой загрузки (чанки по 1 MB — укладываемся в лимиты прокси). */
  @Post('upload-init')
  @UseGuards(JwtAuthGuard)
  async uploadInit(
    @Req() req: { user: JwtPayload },
    @Body('filename') filename: string,
    @Body('mimeType') mimeType: string,
    @Body('totalSize') totalSize: number,
    @Body('conversationId') conversationId?: string,
  ): Promise<{ uploadId: string; key: string; chunkSize: number }> {
    this.logger.log(
      `upload-init: filename=${filename}, totalSize=${totalSize}, user=${req.user.sub}`,
    );
    const mime = (mimeType || '').toLowerCase();
    const allowed = StorageService.getAllowedMimeTypes();
    if (!allowed.has(mime)) {
      throw new BadRequestException(
        'Invalid file type. Allowed: images (jpeg, png, webp, gif), videos (mp4, webm), audio (webm, ogg, m4a/aac)',
      );
    }
    const maxSize = StorageService.getMaxSize(mime);
    if (
      typeof totalSize !== 'number' ||
      totalSize <= 0 ||
      totalSize > maxSize
    ) {
      throw new BadRequestException(
        `Invalid totalSize. Max ${maxSize / 1024 / 1024} MB for this type`,
      );
    }
    const ext = MIME_TO_EXT[mime] ?? 'bin';
    const prefix = conversationId
      ? `media/${conversationId}`
      : `media/${req.user.sub}`;
    const key = `${prefix}/${randomUUID()}.${ext}`;
    const uploadId = randomUUID();
    const tempDirPath = path.join(os.tmpdir(), `upload-${uploadId}`);
    await fs.mkdir(tempDirPath, { recursive: true });
    this.chunkedStore.set(uploadId, {
      key,
      contentType: mime,
      userId: req.user.sub,
      tempDirPath,
      receivedPartIndices: [],
    });
    this.logger.log(
      `upload-init: uploadId=${uploadId}, key=${key}, chunkSize=${CHUNK_SIZE}`,
    );
    return { uploadId, key, chunkSize: CHUNK_SIZE };
  }

  /** Загрузка одного чанка. FormData: uploadId, partIndex (0-based), chunk (файл). Чанк до 1 MB. */
  @Post('upload-chunk')
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(
    FileInterceptor('chunk', {
      storage: multer.memoryStorage(),
      limits: { fileSize: CHUNK_SIZE + 64 * 1024 },
    }),
  )
  async uploadChunk(
    @UploadedFile() chunk: Express.Multer.File | undefined,
    @Req() req: { user: JwtPayload },
    @Body('uploadId') uploadId: string,
    @Body('partIndex') partIndexStr: string,
  ): Promise<{ uploadedParts: number[]; progress: number }> {
    if (!uploadId || chunk?.buffer == null) {
      throw new BadRequestException('uploadId and chunk are required');
    }
    const session = this.chunkedStore.get(uploadId);
    if (!session || session.userId !== req.user.sub) {
      throw new BadRequestException('Invalid or expired upload session');
    }
    const partIndex = parseInt(partIndexStr, 10);
    if (!Number.isFinite(partIndex) || partIndex < 0) {
      throw new BadRequestException('Invalid partIndex');
    }
    if (session.receivedPartIndices.includes(partIndex)) {
      const uploadedParts = [...session.receivedPartIndices].sort(
        (a, b) => a - b,
      );
      return { uploadedParts, progress: uploadedParts.length };
    }
    const chunkPath = path.join(session.tempDirPath, `${partIndex}.chunk`);
    await fs.writeFile(chunkPath, chunk.buffer);
    this.chunkedStore.addPartIndex(uploadId, partIndex);
    const uploadedParts = [
      ...this.chunkedStore.get(uploadId)!.receivedPartIndices,
    ].sort((a, b) => a - b);
    this.logger.debug(
      `upload-chunk: uploadId=${uploadId}, partIndex=${partIndex}, totalReceived=${uploadedParts.length}`,
    );
    return { uploadedParts, progress: uploadedParts.length };
  }

  /** Статус сессии (для возобновления: какие части уже загружены). */
  @Get('upload-status')
  @UseGuards(JwtAuthGuard)
  async uploadStatus(
    @Req() req: { user: JwtPayload },
    @Query('uploadId') uploadId: string,
  ): Promise<{ uploadedPartIndices: number[] } | { error: string }> {
    if (!uploadId) {
      return { error: 'uploadId required' };
    }
    const session = this.chunkedStore.get(uploadId);
    if (!session || session.userId !== req.user.sub) {
      return { error: 'Invalid or expired upload session' };
    }
    const uploadedPartIndices = [...session.receivedPartIndices].sort(
      (a, b) => a - b,
    );
    return { uploadedPartIndices };
  }

  /** Завершение чанковой загрузки: склейка чанков из temp-дира и загрузка в S3. */
  @Post('upload-complete')
  @UseGuards(JwtAuthGuard)
  async uploadComplete(
    @Req() req: { user: JwtPayload },
    @Body('uploadId') uploadId: string,
  ): Promise<{ key: string; url: string; type: 'image' | 'video' | 'voice' }> {
    this.logger.log(
      `upload-complete: uploadId=${uploadId}, user=${req.user.sub}`,
    );
    if (!uploadId) {
      throw new BadRequestException('uploadId is required');
    }
    const session = this.chunkedStore.get(uploadId);
    if (!session || session.userId !== req.user.sub) {
      throw new BadRequestException('Invalid or expired upload session');
    }
    if (session.receivedPartIndices.length === 0) {
      throw new BadRequestException('No parts uploaded');
    }
    const sortedIndices = [...session.receivedPartIndices].sort(
      (a, b) => a - b,
    );
    const buffers: Buffer[] = [];
    for (const partIndex of sortedIndices) {
      const chunkPath = path.join(session.tempDirPath, `${partIndex}.chunk`);
      const buf = await fs.readFile(chunkPath);
      buffers.push(buf);
    }
    const body = Buffer.concat(buffers);
    try {
      await this.storage.upload({
        key: session.key,
        body,
        contentType: session.contentType,
      });
    } catch (e) {
      if (e instanceof StorageUnavailableError) {
        throw new ServiceUnavailableException(e.message);
      }
      throw e;
    } finally {
      try {
        await fs.rm(session.tempDirPath, { recursive: true });
      } catch (rmErr) {
        this.logger.warn(
          `Failed to remove temp dir ${session.tempDirPath}: ${rmErr}`,
        );
      }
      this.chunkedStore.delete(uploadId);
    }
    const url = await this.storage.getUrl(session.key);
    const type = StorageService.isImage(session.contentType)
      ? 'image'
      : StorageService.isVideo(session.contentType)
        ? 'video'
        : 'voice';
    this.logger.log(`upload-complete: key=${session.key}, size=${body.length}`);
    return { key: session.key, url, type };
  }

  @Get('*key')
  async serve(
    @Param('key') keyParam: string | string[],
    @Req() req: Request,
    @Res() res: Response,
    @Query('token') tokenFromQuery?: string,
  ): Promise<void> {
    try {
      const keyRaw = Array.isArray(keyParam)
        ? keyParam.join('/')
        : (keyParam ?? '');
      let key = String(keyRaw).replace(/^\/+/, '');
      try {
        key = decodeURIComponent(key);
      } catch {
        // key stays as-is if decode fails
      }
      const authHeader = req.headers?.authorization;
      const token = authHeader?.startsWith('Bearer ')
        ? authHeader.slice(7)
        : (tokenFromQuery ?? null);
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
      const rangeHeader = req.headers.range;
      const stream = await this.storage.getStream(key, rangeHeader);
      if (!stream?.body) {
        res.status(404).end();
        return;
      }
      res.setHeader('Accept-Ranges', 'bytes');
      if (stream.contentType) {
        res.setHeader('Content-Type', stream.contentType);
      }
      if (stream.isPartial && stream.contentRange) {
        res.status(206);
        res.setHeader('Content-Range', stream.contentRange);
        if (stream.contentLength != null) {
          res.setHeader('Content-Length', String(stream.contentLength));
        }
      }
      stream.body.pipe(res);
    } catch (err) {
      this.logger.error(
        `Media serve error: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err.stack : undefined,
      );
      if (!res.headersSent) {
        res
          .status(500)
          .json({ statusCode: 500, message: 'Internal server error' });
      }
    }
  }
}
