import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';

export interface MinioConfig {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  forcePathStyle?: boolean;
}

export interface UploadResult {
  key: string;
  url: string;
  bucket: string;
  size: number;
  contentType: string;
}

export class MinioClient {
  private client: S3Client;
  private bucketName: string;
  private publicUrl: string;

  constructor(config: MinioConfig) {
    this.bucketName = config.bucketName;
    this.publicUrl = config.endpoint.replace(/\/$/, '');

    this.client = new S3Client({
      endpoint: config.endpoint.replace(/\/$/, ''),
      region: config.region || 'us-east-1',
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      forcePathStyle: config.forcePathStyle ?? true,
    });
  }

  async uploadProfileImage(
    userId: string,
    fileBuffer: Buffer,
    contentType: string,
    originalName: string,
  ): Promise<UploadResult> {
    const extension = originalName.split('.').pop() || 'jpg';
    const key = `profiles/${userId}/${Date.now()}.${extension}`;

    const sanitizedContentType = this.sanitizeContentType(contentType);

    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: key,
        Body: fileBuffer,
        ContentType: sanitizedContentType,
        ACL: 'public-read',
      }),
    );

    return {
      key,
      url: `${this.publicUrl}/${this.bucketName}/${key}`,
      bucket: this.bucketName,
      size: fileBuffer.length,
      contentType: sanitizedContentType,
    };
  }

  async uploadVehicleImage(
    userId: string,
    fileBuffer: Buffer,
    contentType: string,
    originalName: string,
  ): Promise<UploadResult> {
    const extension = originalName.split('.').pop() || 'jpg';
    const key = `vehicles/${userId}/${Date.now()}.${extension}`;

    const sanitizedContentType = this.sanitizeContentType(contentType);

    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: key,
        Body: fileBuffer,
        ContentType: sanitizedContentType,
        ACL: 'public-read',
      }),
    );

    return {
      key,
      url: `${this.publicUrl}/${this.bucketName}/${key}`,
      bucket: this.bucketName,
      size: fileBuffer.length,
      contentType: sanitizedContentType,
    };
  }

  async deleteVehicleImage(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucketName,
        Key: key,
      }),
    );
  }

  async uploadKycDocument(
    userId: string,
    fileBuffer: Buffer,
    contentType: string,
    originalName: string,
    folder: string,
  ): Promise<UploadResult> {
    const extension = originalName.split('.').pop() || 'bin';
    const key = `kyc/${folder}/${userId}/${Date.now()}.${extension}`;

    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: key,
        Body: fileBuffer,
        ContentType: contentType,
        ACL: 'public-read',
      }),
    );

    return {
      key,
      url: `${this.publicUrl}/${this.bucketName}/${key}`,
      bucket: this.bucketName,
      size: fileBuffer.length,
      contentType,
    };
  }

  async deleteProfileImage(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucketName,
        Key: key,
      }),
    );
  }

  async deleteKycDocument(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucketName,
        Key: key,
      }),
    );
  }

  async objectExists(key: string): Promise<boolean> {
    try {
      await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucketName,
          Key: key,
        }),
      );
      return true;
    } catch {
      return false;
    }
  }

  parseObjectKey(url: string): { key: string } | null {
    const match = url.match(new RegExp(`/${this.bucketName}/(.+)$`));
    if (!match) return null;
    return { key: match[1] };
  }

  private sanitizeContentType(contentType: string): string {
    const allowed = ['image/jpeg', 'image/jpg', 'image/png'];
    const normalized = contentType.toLowerCase().trim();

    const isAllowed = allowed.includes(normalized);
    if (!isAllowed) {
      throw new Error(`Unsupported image type: ${contentType}. Allowed: ${allowed.join(', ')}`);
    }

    return normalized;
  }
}

let minioClientInstance: MinioClient | null = null;

export function getMinioClient(): MinioClient {
  if (!minioClientInstance) {
    const requiredEnv = [
      'S3_ENDPOINT',
      'S3_REGION',
      'S3_ACCESS_KEY_ID',
      'S3_SECRET_ACCESS_KEY',
      'S3_BUCKET_NAME',
    ];

    for (const env of requiredEnv) {
      if (!process.env[env]) {
        throw new Error(`Missing required environment variable: ${env}`);
      }
    }

    minioClientInstance = new MinioClient({
      endpoint: process.env.S3_ENDPOINT!,
      region: process.env.S3_REGION!,
      accessKeyId: process.env.S3_ACCESS_KEY_ID!,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
      bucketName: process.env.S3_BUCKET_NAME!,
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
    });
  }

  return minioClientInstance;
}
