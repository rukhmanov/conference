import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  type CompletedPart,
} from '@aws-sdk/client-s3';

export class StorageUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageUnavailableError';
  }
}

const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);
const ALLOWED_VIDEO_TYPES = new Set(['video/mp4', 'video/webm']);
const ALLOWED_AUDIO_TYPES = new Set([
  // Web (MediaRecorder)
  'audio/webm',
  'audio/ogg',
  // iOS/Android (часто m4a)
  'audio/mp4',
  'audio/aac',
  'audio/m4a',
]);
const MAX_IMAGE_SIZE = 10 * 1024 * 1024; // 10 MB
const MAX_VIDEO_SIZE = 100 * 1024 * 1024; // 100 MB
const MAX_AUDIO_SIZE = 25 * 1024 * 1024; // 25 MB

/** Размер чанка для чанковой загрузки (накопление в temp-файлы, затем PutObject). 512 KB — укладывается в строгие лимиты прокси/Cloudflare. */
export const CHUNK_SIZE = 512 * 1024; // 512 KB

const RETRYABLE_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'EPIPE',
  'ENOTFOUND',
]);
const S3_RETRY_ATTEMPTS = 3;
const S3_RETRY_DELAY_MS = 500;

function isRetryableNetworkError(e: unknown): boolean {
  const code =
    e && typeof e === 'object' && 'code' in e
      ? (e as NodeJS.ErrnoException).code
      : null;
  return typeof code === 'string' && RETRYABLE_NETWORK_CODES.has(code);
}

async function withRetry<T>(
  fn: () => Promise<T>,
  logger: Logger,
  label: string,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= S3_RETRY_ATTEMPTS; attempt++) {
    try {
      return await fn();
    } catch (e) {
      lastError = e;
      if (attempt < S3_RETRY_ATTEMPTS && isRetryableNetworkError(e)) {
        logger.warn(
          `${label} attempt ${attempt}/${S3_RETRY_ATTEMPTS} failed (${(e as Error).message}), retrying...`,
        );
        await new Promise((r) => setTimeout(r, S3_RETRY_DELAY_MS));
      } else {
        throw e;
      }
    }
  }
  throw lastError;
}

@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly publicBaseUrl: string | null;

  constructor(private readonly config: ConfigService) {
    // Отключаем шумные информационные логи (оставляем warn/error).
    this.logger.log = () => {};
    this.logger.debug = () => {};
    this.logger.verbose = () => {};

    const endpoint = this.config.get<string>('S3_ENDPOINT');
    const region = this.config.get<string>('S3_REGION') ?? 'us-east-1';
    this.bucket = this.config.get<string>('S3_BUCKET') ?? 'chat-media';
    this.publicBaseUrl = this.config.get<string>('S3_PUBLIC_URL') ?? null;
    const accessKey = this.config.get<string>('S3_ACCESS_KEY') ?? '';
    const secretKey = this.config.get<string>('S3_SECRET_KEY') ?? '';

    if (!endpoint || !accessKey || !secretKey) {
      this.logger.warn(
        'S3/MinIO not configured (S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY). Media upload will fail with 503.',
      );
    }

    this.client = new S3Client({
      region,
      endpoint: endpoint ?? undefined,
      forcePathStyle: true,
      credentials: {
        accessKeyId: accessKey,
        secretAccessKey: secretKey,
      },
    });
  }

  async onModuleInit(): Promise<void> {
    const endpoint = this.config.get<string>('S3_ENDPOINT');
    if (endpoint) {
      this.logger.log(
        `S3/MinIO endpoint: ${endpoint} (bucket: ${this.bucket})`,
      );
    }
    try {
      await withRetry(
        () => this.client.send(new HeadBucketCommand({ Bucket: this.bucket })),
        this.logger,
        'HeadBucket',
      );
    } catch {
      try {
        await withRetry(
          () =>
            this.client.send(new CreateBucketCommand({ Bucket: this.bucket })),
          this.logger,
          'CreateBucket',
        );
        this.logger.log(`Bucket ${this.bucket} created`);
      } catch (e) {
        this.logger.warn(
          `Could not reach MinIO at ${endpoint ?? '?'}. Ensure MinIO is running (e.g. npm run dev:minio) and S3_ENDPOINT in .env is correct (e.g. http://localhost:9000). Error: ${e instanceof Error ? e.message : e}`,
        );
      }
    }
  }

  static getAllowedMimeTypes(): Set<string> {
    return new Set([
      ...ALLOWED_IMAGE_TYPES,
      ...ALLOWED_VIDEO_TYPES,
      ...ALLOWED_AUDIO_TYPES,
    ]);
  }

  static isImage(mime: string): boolean {
    return ALLOWED_IMAGE_TYPES.has(mime);
  }

  static isVideo(mime: string): boolean {
    return ALLOWED_VIDEO_TYPES.has(mime);
  }

  static isAudio(mime: string): boolean {
    return ALLOWED_AUDIO_TYPES.has(mime);
  }

  static getMaxSize(mime: string): number {
    if (ALLOWED_IMAGE_TYPES.has(mime)) return MAX_IMAGE_SIZE;
    if (ALLOWED_VIDEO_TYPES.has(mime)) return MAX_VIDEO_SIZE;
    if (ALLOWED_AUDIO_TYPES.has(mime)) return MAX_AUDIO_SIZE;
    return 0;
  }

  /** Загрузить файл, вернуть ключ (path) в бакете. */
  async upload(params: {
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<{ key: string }> {
    const endpoint = this.config.get<string>('S3_ENDPOINT');
    const accessKey = this.config.get<string>('S3_ACCESS_KEY') ?? '';
    const secretKey = this.config.get<string>('S3_SECRET_KEY') ?? '';
    if (!endpoint || !accessKey || !secretKey) {
      throw new StorageUnavailableError(
        'Media storage is not configured. Set S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY (and run MinIO or use S3).',
      );
    }
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: params.key,
          Body: params.body,
          ContentType: params.contentType,
        }),
      );
      return { key: params.key };
    } catch (e) {
      this.logger.error(
        `S3 upload failed: ${e instanceof Error ? e.message : e}`,
      );
      throw new StorageUnavailableError(
        'Media storage unavailable. Check S3/MinIO configuration and that the service is running.',
      );
    }
  }

  private ensureStorage(): void {
    const endpoint = this.config.get<string>('S3_ENDPOINT');
    const accessKey = this.config.get<string>('S3_ACCESS_KEY') ?? '';
    const secretKey = this.config.get<string>('S3_SECRET_KEY') ?? '';
    if (!endpoint || !accessKey || !secretKey) {
      throw new StorageUnavailableError(
        'Media storage is not configured. Set S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY.',
      );
    }
  }

  /** Начать multipart-загрузку в S3. */
  async createMultipartUpload(
    key: string,
    contentType: string,
  ): Promise<{ uploadId: string }> {
    this.ensureStorage();
    try {
      const out = await withRetry(
        () =>
          this.client.send(
            new CreateMultipartUploadCommand({
              Bucket: this.bucket,
              Key: key,
              ContentType: contentType,
            }),
          ),
        this.logger,
        'createMultipartUpload',
      );
      if (!out.UploadId) throw new Error('No UploadId returned');
      return { uploadId: out.UploadId };
    } catch (e) {
      this.logger.error(
        `S3 createMultipartUpload failed: ${e instanceof Error ? e.message : e}`,
      );
      throw new StorageUnavailableError(
        'MinIO/S3 unavailable. Ensure MinIO is running (npm run dev:minio) and S3_ENDPOINT is http://localhost:9000.',
      );
    }
  }

  /** Загрузить одну часть. partNumber 1-based. Возвращает ETag для complete. */
  async uploadPart(params: {
    key: string;
    uploadId: string;
    partNumber: number;
    body: Buffer;
  }): Promise<{ etag: string }> {
    this.ensureStorage();
    try {
      const out = await withRetry(
        () =>
          this.client.send(
            new UploadPartCommand({
              Bucket: this.bucket,
              Key: params.key,
              UploadId: params.uploadId,
              PartNumber: params.partNumber,
              Body: params.body,
            }),
          ),
        this.logger,
        'uploadPart',
      );
      const etag = out.ETag;
      if (!etag) throw new Error('No ETag returned');
      return { etag };
    } catch (e) {
      this.logger.error(
        `S3 uploadPart failed: ${e instanceof Error ? e.message : e}`,
      );
      throw new StorageUnavailableError('S3 uploadPart failed.');
    }
  }

  /** Завершить multipart-загрузку. parts: { partNumber, etag }[] по порядку. */
  async completeMultipartUpload(params: {
    key: string;
    uploadId: string;
    parts: { partNumber: number; etag: string }[];
  }): Promise<{ key: string }> {
    this.ensureStorage();
    const completedParts: CompletedPart[] = params.parts
      .sort((a, b) => a.partNumber - b.partNumber)
      .map((p) => ({ ETag: p.etag, PartNumber: p.partNumber }));
    try {
      await withRetry(
        () =>
          this.client.send(
            new CompleteMultipartUploadCommand({
              Bucket: this.bucket,
              Key: params.key,
              UploadId: params.uploadId,
              MultipartUpload: { Parts: completedParts },
            }),
          ),
        this.logger,
        'completeMultipartUpload',
      );
      return { key: params.key };
    } catch (e) {
      this.logger.error(
        `S3 completeMultipartUpload failed: ${e instanceof Error ? e.message : e}`,
      );
      throw new StorageUnavailableError('S3 completeMultipartUpload failed.');
    }
  }

  /** Отменить multipart-загрузку (очистка на S3). */
  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    this.ensureStorage();
    try {
      await this.client.send(
        new AbortMultipartUploadCommand({
          Bucket: this.bucket,
          Key: key,
          UploadId: uploadId,
        }),
      );
    } catch (e) {
      this.logger.warn(
        `S3 abortMultipartUpload failed: ${e instanceof Error ? e.message : e}`,
      );
    }
  }

  /** Получить поток для чтения объекта (для прокси). range — значение заголовка Range, например "bytes=0-1023". */
  async getStream(
    key: string,
    range?: string,
  ): Promise<{
    body: NodeJS.ReadableStream;
    contentType?: string;
    contentLength?: number;
    contentRange?: string;
    isPartial?: boolean;
  } | null> {
    try {
      const out = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
          ...(range && { Range: range }),
        }),
      );
      return {
        body: out.Body as NodeJS.ReadableStream,
        contentType: out.ContentType ?? undefined,
        contentLength: out.ContentLength ?? undefined,
        contentRange: out.ContentRange ?? undefined,
        isPartial: !!range,
      };
    } catch {
      return null;
    }
  }

  /** Публичный URL по ключу (только если настроен S3_PUBLIC_URL). Иначе пустая строка — клиент использует GET /api/media/:key?token=... */
  async getUrl(key: string): Promise<string> {
    if (!this.publicBaseUrl) return '';
    const base = this.publicBaseUrl.replace(/\/$/, '');
    return `${base}/${key}`;
  }

  /** Удалить объект из хранилища по ключу. Ошибки логируются, не пробрасываются (best-effort). */
  async delete(key: string): Promise<void> {
    const endpoint = this.config.get<string>('S3_ENDPOINT');
    if (!endpoint) return;
    try {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
      );
    } catch (e) {
      this.logger.warn(
        `S3 delete failed for key ${key}: ${e instanceof Error ? e.message : e}`,
      );
    }
  }
}
