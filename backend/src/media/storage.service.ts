import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  CreateBucketCommand,
} from '@aws-sdk/client-s3';

const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);
const ALLOWED_VIDEO_TYPES = new Set(['video/mp4', 'video/webm']);
const MAX_IMAGE_SIZE = 10 * 1024 * 1024; // 10 MB
const MAX_VIDEO_SIZE = 100 * 1024 * 1024; // 100 MB
const PRESIGNED_EXPIRES_IN = 3600; // 1 hour

@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly publicBaseUrl: string | null;

  constructor(private readonly config: ConfigService) {
    const endpoint = this.config.get<string>('S3_ENDPOINT');
    const region = this.config.get<string>('S3_REGION') ?? 'us-east-1';
    this.bucket = this.config.get<string>('S3_BUCKET') ?? 'chat-media';
    this.publicBaseUrl = this.config.get<string>('S3_PUBLIC_URL') ?? null;

    this.client = new S3Client({
      region,
      endpoint: endpoint ?? undefined,
      forcePathStyle: true,
      credentials: {
        accessKeyId: this.config.get<string>('S3_ACCESS_KEY') ?? '',
        secretAccessKey: this.config.get<string>('S3_SECRET_KEY') ?? '',
      },
    });
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      try {
        await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
        this.logger.log(`Bucket ${this.bucket} created`);
      } catch (e) {
        this.logger.warn(`Could not ensure bucket ${this.bucket}: ${e}`);
      }
    }
  }

  static getAllowedMimeTypes(): Set<string> {
    return new Set([...ALLOWED_IMAGE_TYPES, ...ALLOWED_VIDEO_TYPES]);
  }

  static isImage(mime: string): boolean {
    return ALLOWED_IMAGE_TYPES.has(mime);
  }

  static isVideo(mime: string): boolean {
    return ALLOWED_VIDEO_TYPES.has(mime);
  }

  static getMaxSize(mime: string): number {
    if (ALLOWED_IMAGE_TYPES.has(mime)) return MAX_IMAGE_SIZE;
    if (ALLOWED_VIDEO_TYPES.has(mime)) return MAX_VIDEO_SIZE;
    return 0;
  }

  /** Загрузить файл, вернуть ключ (path) в бакете. */
  async upload(params: {
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<{ key: string }> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: params.key,
        Body: params.body,
        ContentType: params.contentType,
      }),
    );
    return { key: params.key };
  }

  /** Получить поток для чтения объекта (для прокси). */
  async getStream(key: string): Promise<{ body: NodeJS.ReadableStream; contentType?: string } | null> {
    try {
      const out = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return {
        body: out.Body as NodeJS.ReadableStream,
        contentType: out.ContentType ?? undefined,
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
}
