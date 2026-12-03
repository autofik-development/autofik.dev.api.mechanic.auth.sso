import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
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
    mechanicId: string,
    fileBuffer: Buffer,
    contentType: string,
    originalName: string,
  ): Promise<UploadResult> {
    const extension = originalName.split('.').pop() || 'jpg';
    const key = `profiles/${mechanicId}/${Date.now()}.${extension}`;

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

  async uploadKycDocument(
    mechanicId: string,
    fileBuffer: Buffer,
    contentType: string,
    originalName: string,
    folder: string,
  ): Promise<UploadResult> {
    const extension = originalName.split('.').pop() || 'bin';
    const key = `kyc/${folder}/${mechanicId}/${Date.now()}.${extension}`;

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

  // Removes everything uploaded for one mechanic and returns what could not be
  // removed. Listing by folder also catches files the database no longer points
  // to; `storedUrls` are still deleted if listing is not permitted.
  async deleteMechanicFiles(mechanicId: string, storedUrls: string[]): Promise<string[]> {
    // An empty id would widen the prefixes below beyond one mechanic.
    if (!mechanicId) throw new Error('mechanicId is required to delete mechanic files');

    // Mirrors the key layout of uploadProfileImage and uploadKycDocument.
    const prefixes = [
      `profiles/${mechanicId}/`,
      ...['selfie', 'work-video', 'national-id'].map((folder) => `kyc/${folder}/${mechanicId}/`),
    ];
    const keys = new Set<string>();
    const failed: string[] = [];

    for (const url of storedUrls) {
      const parsed = this.parseObjectKey(url);
      if (parsed) keys.add(parsed.key);
    }

    for (const prefix of prefixes) {
      try {
        for (const key of await this.listKeys(prefix)) keys.add(key);
      } catch (err) {
        console.error(`[MinioClient] failed to list ${prefix}:`, err);
        failed.push(prefix);
      }
    }

    // One request per object: bulk DeleteObjects is rejected by some MinIO
    // versions because of the SDK's checksum headers.
    for (const key of keys) {
      try {
        await this.client.send(new DeleteObjectCommand({ Bucket: this.bucketName, Key: key }));
      } catch (err) {
        console.error(`[MinioClient] failed to delete ${key}:`, err);
        failed.push(key);
      }
    }

    return failed;
  }

  private async listKeys(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucketName,
          Prefix: prefix,
          ContinuationToken: token,
        }),
      );
      for (const object of page.Contents ?? []) {
        if (object.Key) keys.push(object.Key);
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return keys;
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
