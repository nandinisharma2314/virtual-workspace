import { Injectable, Logger } from '@nestjs/common';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

export type StorageProvider = 'cloudflare-r2' | 'aws-s3' | 'local-dev';

export interface StorageStatus {
  isConfigured: boolean;
  provider: StorageProvider;
  bucketName: string | null;
  publicUrl: string | null;
}

const SIGNED_URL_TTL_SECONDS = 3600;
// ws-<workspaceId>/<uuid>-<sanitised file name>
const STORAGE_KEY_PATTERN = /^ws-\d+\/[0-9a-f-]{36}-[A-Za-z0-9._-]{1,200}$/;

/** RFC 6266 Content-Disposition with an ASCII fallback and a UTF-8 file name. */
export function contentDisposition(fileName: string) {
  const fallback = fileName
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\]/g, '_');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/**
 * Object storage for uploaded files: Cloudflare R2 or S3 when configured, otherwise a local
 * directory (development only) behind HMAC-signed upload/download URLs served by this API.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private s3Client: S3Client | null = null;
  private bucketName: string | null = null;
  private publicUrl: string | null = null;
  readonly provider: StorageProvider;
  readonly localDir = path.resolve(process.env.LOCAL_UPLOAD_DIR || 'uploads');

  constructor() {
    const {
      R2_ACCOUNT_ID,
      R2_ACCESS_KEY_ID,
      R2_SECRET_ACCESS_KEY,
      R2_BUCKET_NAME,
      R2_PUBLIC_URL,
    } = process.env;
    const {
      AWS_ACCESS_KEY_ID,
      AWS_SECRET_ACCESS_KEY,
      AWS_S3_BUCKET,
      S3_ENDPOINT,
      S3_PUBLIC_URL,
    } = process.env;

    if (
      R2_ACCOUNT_ID &&
      R2_ACCESS_KEY_ID &&
      R2_SECRET_ACCESS_KEY &&
      R2_BUCKET_NAME
    ) {
      this.provider = 'cloudflare-r2';
      this.bucketName = R2_BUCKET_NAME;
      this.publicUrl = R2_PUBLIC_URL ? R2_PUBLIC_URL.replace(/\/$/, '') : null;
      this.s3Client = new S3Client({
        region: 'auto',
        endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: R2_ACCESS_KEY_ID,
          secretAccessKey: R2_SECRET_ACCESS_KEY,
        },
      });
      this.logger.log(`Using Cloudflare R2 bucket ${this.bucketName}`);
    } else if (AWS_ACCESS_KEY_ID && AWS_SECRET_ACCESS_KEY && AWS_S3_BUCKET) {
      const region = process.env.AWS_REGION || 'us-east-1';
      this.provider = 'aws-s3';
      this.bucketName = AWS_S3_BUCKET;
      this.publicUrl = S3_PUBLIC_URL ? S3_PUBLIC_URL.replace(/\/$/, '') : null;
      this.s3Client = new S3Client({
        region,
        ...(S3_ENDPOINT ? { endpoint: S3_ENDPOINT, forcePathStyle: true } : {}),
        credentials: {
          accessKeyId: AWS_ACCESS_KEY_ID,
          secretAccessKey: AWS_SECRET_ACCESS_KEY,
        },
      });
      this.logger.log(`Using S3 bucket ${this.bucketName} (region ${region})`);
    } else {
      this.provider = 'local-dev';
      this.logger.warn(
        process.env.NODE_ENV === 'production'
          ? 'No object storage configured: file uploads are disabled.'
          : `No object storage configured: files are stored locally in ${this.localDir} (development only).`,
      );
    }
  }

  get isConfigured() {
    return this.provider !== 'local-dev';
  }

  /** Local disk storage is only offered outside production. */
  get localStorageEnabled() {
    return !this.isConfigured && process.env.NODE_ENV !== 'production';
  }

  getStatus(): StorageStatus {
    return {
      isConfigured: this.isConfigured,
      provider: this.provider,
      bucketName: this.bucketName,
      publicUrl: this.publicUrl,
    };
  }

  static buildKey(workspaceId: number, fileName: string) {
    const sanitized =
      fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-200) || 'file';
    return `ws-${workspaceId}/${crypto.randomUUID()}-${sanitized}`;
  }

  static isKeyForWorkspace(key: string, workspaceId: number) {
    return (
      STORAGE_KEY_PATTERN.test(key) && key.startsWith(`ws-${workspaceId}/`)
    );
  }

  publicUrlFor(key: string) {
    return this.publicUrl ? `${this.publicUrl}/${key}` : null;
  }

  // --- Signed URLs for the local development store ---

  private apiBaseUrl() {
    return (
      process.env.API_PUBLIC_URL ||
      `http://localhost:${process.env.PORT || 3001}`
    ).replace(/\/$/, '');
  }

  private sign(
    action: 'upload' | 'download',
    key: string,
    expires: number,
    extra = '',
  ) {
    return crypto
      .createHmac('sha256', process.env.JWT_SECRET || '')
      .update(`${action}:${key}:${expires}:${extra}`)
      .digest('hex');
  }

  verifyLocalSignature(
    action: 'upload' | 'download',
    key: string,
    expires: string,
    sig: string,
    extra = '',
  ) {
    const expiresAt = Number(expires);
    if (
      !STORAGE_KEY_PATTERN.test(key) ||
      !Number.isFinite(expiresAt) ||
      expiresAt * 1000 < Date.now()
    ) {
      return false;
    }
    const expected = Buffer.from(this.sign(action, key, expiresAt, extra));
    const given = Buffer.from(String(sig || ''));
    return (
      expected.length === given.length &&
      crypto.timingSafeEqual(expected, given)
    );
  }

  localPathFor(key: string) {
    if (!STORAGE_KEY_PATTERN.test(key)) {
      throw new Error('Invalid storage key');
    }
    return path.join(this.localDir, key);
  }

  // --- Operations ---

  async createUploadUrl(key: string, contentType: string, size: number) {
    if (this.s3Client && this.bucketName) {
      const command = new PutObjectCommand({
        Bucket: this.bucketName,
        Key: key,
        ContentType: contentType || 'application/octet-stream',
        // Binding the length to the signature stops uploads larger than the declared size.
        ContentLength: size,
      });
      return getSignedUrl(this.s3Client, command, {
        expiresIn: SIGNED_URL_TTL_SECONDS,
      });
    }
    if (!this.localStorageEnabled) {
      throw new Error('File storage is not configured');
    }
    const expires = Math.floor(Date.now() / 1000) + SIGNED_URL_TTL_SECONDS;
    const params = new URLSearchParams({
      key,
      size: String(size),
      expires: String(expires),
      sig: this.sign('upload', key, expires, String(size)),
    });
    return `${this.apiBaseUrl()}/files/dev-upload?${params.toString()}`;
  }

  async createDownloadUrl(key: string, fileName: string) {
    const publicUrl = this.publicUrlFor(key);
    if (publicUrl) return publicUrl;

    if (this.s3Client && this.bucketName) {
      const command = new GetObjectCommand({
        Bucket: this.bucketName,
        Key: key,
        ResponseContentDisposition: contentDisposition(fileName),
      });
      return getSignedUrl(this.s3Client, command, {
        expiresIn: SIGNED_URL_TTL_SECONDS,
      });
    }
    if (!this.localStorageEnabled) {
      throw new Error('File storage is not configured');
    }
    const expires = Math.floor(Date.now() / 1000) + SIGNED_URL_TTL_SECONDS;
    const params = new URLSearchParams({
      key,
      name: fileName,
      expires: String(expires),
      sig: this.sign('download', key, expires, fileName),
    });
    return `${this.apiBaseUrl()}/files/dev-download?${params.toString()}`;
  }

  /** Size in bytes of a stored object, or null when nothing was uploaded under that key. */
  async statObject(key: string): Promise<number | null> {
    try {
      if (this.s3Client && this.bucketName) {
        const head = await this.s3Client.send(
          new HeadObjectCommand({ Bucket: this.bucketName, Key: key }),
        );
        return head.ContentLength ?? 0;
      }
      if (!this.localStorageEnabled) return null;
      const stat = await fs.promises.stat(this.localPathFor(key));
      return stat.isFile() ? stat.size : null;
    } catch {
      return null;
    }
  }

  /** Best-effort removal; failures are logged so database deletes never get stuck on storage. */
  async deleteObjects(keys: Array<string | null | undefined>) {
    for (const key of keys) {
      if (!key) continue;
      try {
        if (this.s3Client && this.bucketName) {
          await this.s3Client.send(
            new DeleteObjectCommand({ Bucket: this.bucketName, Key: key }),
          );
        } else if (STORAGE_KEY_PATTERN.test(key)) {
          await fs.promises.rm(this.localPathFor(key), { force: true });
        }
      } catch (err) {
        this.logger.warn(`Could not delete stored object ${key}: ${err}`);
      }
    }
  }
}
