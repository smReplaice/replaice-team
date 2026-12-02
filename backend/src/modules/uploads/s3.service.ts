import { Injectable, Logger } from '@nestjs/common';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomBytes } from 'crypto';

const ALLOWED_MIME = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword',
  'text/plain',
];

@Injectable()
export class S3Service {
  private readonly logger = new Logger(S3Service.name);
  private client: S3Client | null = null;
  private bucket = process.env.S3_BUCKET || '';

  private getClient(): S3Client | null {
    if (!this.bucket || !process.env.S3_ACCESS_KEY_ID || !process.env.S3_SECRET_ACCESS_KEY) {
      return null;
    }
    if (!this.client) {
      this.client = new S3Client({
        region: process.env.S3_REGION || 'ap-south-1',
        credentials: {
          accessKeyId: process.env.S3_ACCESS_KEY_ID,
          secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
        },
      });
    }
    return this.client;
  }

  storageAvailable(): boolean {
    return this.getClient() !== null;
  }

  buildKey(purpose: string, fileName: string, context?: string): string {
    const safe = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80);
    const date = new Date().toISOString().slice(0, 10);
    return `replaice-team/${purpose}/${context || 'general'}/${date}/${randomBytes(8).toString('hex')}-${safe}`;
  }

  validateMime(mime: string): boolean {
    return ALLOWED_MIME.includes(mime);
  }

  /** Presigned PUT so clients upload directly to S3 without a server relay. */
  async presignUpload(key: string, contentType: string, expiresIn = 900): Promise<string> {
    const client = this.getClient();
    if (!client) throw new Error('S3 storage is not configured');
    return getSignedUrl(client, new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }), {
      expiresIn,
    });
  }

  /** Short-lived signed download URL. */
  async presignDownload(key: string, expiresIn = 300): Promise<string> {
    const client = this.getClient();
    if (!client) throw new Error('S3 storage is not configured');
    return getSignedUrl(client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn });
  }

  async putBuffer(key: string, body: Buffer, contentType: string): Promise<void> {
    const client = this.getClient();
    if (!client) {
      this.logger.warn(`S3 not configured — skipping upload of ${key} (${body.length} bytes)`);
      return;
    }
    await client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }));
  }

  /** Cheap existence probe (used to give friendly errors instead of raw S3 404s). */
  async objectExists(key: string): Promise<boolean> {
    const client = this.getClient();
    if (!client) return false;
    try {
      await client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch {
      return false;
    }
  }

  async deleteObject(key: string): Promise<void> {
    const client = this.getClient();
    if (!client) return;
    await client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}
