import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
  const mockSend = vi.fn();
  const mockS3ClientCtor = vi.fn(function MockS3Client(this: any) {
    this.send = mockSend;
  });
  const mockPutObjectCommand = vi.fn(function PutObjectCommand(this: any, input: any) {
    this.input = input;
  });
  const mockDeleteObjectCommand = vi.fn(function DeleteObjectCommand(this: any, input: any) {
    this.input = input;
  });
  const mockHeadObjectCommand = vi.fn(function HeadObjectCommand(this: any, input: any) {
    this.input = input;
  });
  const mockListObjectsV2Command = vi.fn(function ListObjectsV2Command(this: any, input: any) {
    this.input = input;
  });
  return {
    mockSend,
    mockS3ClientCtor,
    mockPutObjectCommand,
    mockDeleteObjectCommand,
    mockHeadObjectCommand,
    mockListObjectsV2Command,
  };
});

vi.mock('@aws-sdk/client-s3', () => ({
  S3Client: hoisted.mockS3ClientCtor,
  PutObjectCommand: hoisted.mockPutObjectCommand,
  DeleteObjectCommand: hoisted.mockDeleteObjectCommand,
  HeadObjectCommand: hoisted.mockHeadObjectCommand,
  ListObjectsV2Command: hoisted.mockListObjectsV2Command,
}));

import { MinioClient, getMinioClient } from '../../src/config/minioConfig';

const baseConfig = {
  endpoint: 'https://minio.example.com/',
  region: 'us-east-1',
  accessKeyId: 'AKIA',
  secretAccessKey: 'secret',
  bucketName: 'my-bucket',
};

describe('MinioClient', () => {
  beforeEach(() => {
    hoisted.mockSend.mockReset();
    hoisted.mockS3ClientCtor.mockClear();
    hoisted.mockPutObjectCommand.mockClear();
    hoisted.mockDeleteObjectCommand.mockClear();
    hoisted.mockHeadObjectCommand.mockClear();
  });

  it('constructs the S3Client with a trailing slash stripped from the endpoint and forcePathStyle defaulted to true', () => {
    new MinioClient(baseConfig);

    expect(hoisted.mockS3ClientCtor).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: 'https://minio.example.com',
        region: 'us-east-1',
        credentials: { accessKeyId: 'AKIA', secretAccessKey: 'secret' },
        forcePathStyle: true,
      }),
    );
  });

  it('defaults region to us-east-1 when not provided', () => {
    new MinioClient({ ...baseConfig, region: '' });

    expect(hoisted.mockS3ClientCtor).toHaveBeenCalledWith(
      expect.objectContaining({ region: 'us-east-1' }),
    );
  });

  it('honors forcePathStyle: false when explicitly configured', () => {
    new MinioClient({ ...baseConfig, forcePathStyle: false });

    expect(hoisted.mockS3ClientCtor).toHaveBeenCalledWith(
      expect.objectContaining({ forcePathStyle: false }),
    );
  });

  describe('uploadProfileImage', () => {
    it('uploads with a sanitized content type and returns the upload result', async () => {
      hoisted.mockSend.mockResolvedValue({});
      const client = new MinioClient(baseConfig);

      const result = await client.uploadProfileImage(
        'user-1',
        Buffer.from('abc'),
        'IMAGE/JPEG',
        'photo.JPG',
      );

      expect(hoisted.mockPutObjectCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          Bucket: 'my-bucket',
          ContentType: 'image/jpeg',
          ACL: 'public-read',
        }),
      );
      expect(result.bucket).toBe('my-bucket');
      expect(result.contentType).toBe('image/jpeg');
      expect(result.size).toBe(3);
      expect(result.key).toMatch(/^profiles\/user-1\/\d+\.JPG$/);
      expect(result.url).toBe(`https://minio.example.com/my-bucket/${result.key}`);
    });

    it('defaults the extension to jpg when the original name has a trailing dot (empty extension)', async () => {
      hoisted.mockSend.mockResolvedValue({});
      const client = new MinioClient(baseConfig);

      const result = await client.uploadProfileImage(
        'user-1',
        Buffer.from('abc'),
        'image/png',
        'noext.',
      );

      expect(result.key).toMatch(/^profiles\/user-1\/\d+\.jpg$/);
    });

    it('throws for an unsupported content type', async () => {
      const client = new MinioClient(baseConfig);

      await expect(
        client.uploadProfileImage('user-1', Buffer.from('abc'), 'image/gif', 'photo.gif'),
      ).rejects.toThrow('Unsupported image type: image/gif. Allowed: image/jpeg, image/jpg, image/png');
      expect(hoisted.mockSend).not.toHaveBeenCalled();
    });
  });

  describe('uploadKycDocument', () => {
    it('uploads without content-type sanitization and returns the upload result', async () => {
      hoisted.mockSend.mockResolvedValue({});
      const client = new MinioClient(baseConfig);

      const result = await client.uploadKycDocument(
        'user-1',
        Buffer.from('hello'),
        'application/pdf',
        'doc.pdf',
        'passports',
      );

      expect(hoisted.mockPutObjectCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          Bucket: 'my-bucket',
          ContentType: 'application/pdf',
          ACL: 'public-read',
        }),
      );
      expect(result.key).toMatch(/^kyc\/passports\/user-1\/\d+\.pdf$/);
      expect(result.contentType).toBe('application/pdf');
      expect(result.size).toBe(5);
    });

    it('defaults the extension to bin when the original name has a trailing dot (empty extension)', async () => {
      hoisted.mockSend.mockResolvedValue({});
      const client = new MinioClient(baseConfig);

      const result = await client.uploadKycDocument(
        'user-1',
        Buffer.from('hello'),
        'application/octet-stream',
        'noext.',
        'misc',
      );

      expect(result.key).toMatch(/^kyc\/misc\/user-1\/\d+\.bin$/);
    });
  });

  it('deleteProfileImage sends a DeleteObjectCommand for the given key', async () => {
    hoisted.mockSend.mockResolvedValue({});
    const client = new MinioClient(baseConfig);

    await client.deleteProfileImage('profiles/user-1/123.jpg');

    expect(hoisted.mockDeleteObjectCommand).toHaveBeenCalledWith({
      Bucket: 'my-bucket',
      Key: 'profiles/user-1/123.jpg',
    });
  });

  it('deleteKycDocument sends a DeleteObjectCommand for the given key', async () => {
    hoisted.mockSend.mockResolvedValue({});
    const client = new MinioClient(baseConfig);

    await client.deleteKycDocument('kyc/passports/user-1/123.pdf');

    expect(hoisted.mockDeleteObjectCommand).toHaveBeenCalledWith({
      Bucket: 'my-bucket',
      Key: 'kyc/passports/user-1/123.pdf',
    });
  });

  describe('objectExists', () => {
    it('returns true when HeadObjectCommand succeeds', async () => {
      hoisted.mockSend.mockResolvedValue({});
      const client = new MinioClient(baseConfig);

      await expect(client.objectExists('some/key')).resolves.toBe(true);
      expect(hoisted.mockHeadObjectCommand).toHaveBeenCalledWith({
        Bucket: 'my-bucket',
        Key: 'some/key',
      });
    });

    it('returns false when HeadObjectCommand throws (object not found)', async () => {
      hoisted.mockSend.mockRejectedValue(new Error('NotFound'));
      const client = new MinioClient(baseConfig);

      await expect(client.objectExists('missing/key')).resolves.toBe(false);
    });
  });

  describe('parseObjectKey', () => {
    it('extracts the key from a URL that contains the bucket name', () => {
      const client = new MinioClient(baseConfig);

      const result = client.parseObjectKey(
        'https://minio.example.com/my-bucket/profiles/user-1/123.jpg',
      );

      expect(result).toEqual({ key: 'profiles/user-1/123.jpg' });
    });

    it('returns null when the URL does not contain the bucket name', () => {
      const client = new MinioClient(baseConfig);

      const result = client.parseObjectKey('https://other.example.com/other-bucket/foo.jpg');

      expect(result).toBeNull();
    });
  });
});

describe('getMinioClient', () => {
  const ORIGINAL_ENV = process.env;

  beforeEach(() => {
    vi.resetModules();
    hoisted.mockSend.mockReset();
    hoisted.mockS3ClientCtor.mockClear();
    process.env = { ...ORIGINAL_ENV };
    delete process.env.S3_ENDPOINT;
    delete process.env.S3_REGION;
    delete process.env.S3_ACCESS_KEY_ID;
    delete process.env.S3_SECRET_ACCESS_KEY;
    delete process.env.S3_BUCKET_NAME;
    delete process.env.S3_FORCE_PATH_STYLE;
  });

  afterEach(() => {
    process.env = ORIGINAL_ENV;
  });

  const requiredEnvVars = [
    'S3_ENDPOINT',
    'S3_REGION',
    'S3_ACCESS_KEY_ID',
    'S3_SECRET_ACCESS_KEY',
    'S3_BUCKET_NAME',
  ];

  function setAllRequiredEnv() {
    process.env.S3_ENDPOINT = 'https://s3.example.com';
    process.env.S3_REGION = 'ap-southeast-1';
    process.env.S3_ACCESS_KEY_ID = 'access-key';
    process.env.S3_SECRET_ACCESS_KEY = 'secret-key';
    process.env.S3_BUCKET_NAME = 'bucket-name';
  }

  it.each(requiredEnvVars)('throws when %s is missing', async (missingVar) => {
    setAllRequiredEnv();
    delete process.env[missingVar];

    const { getMinioClient: freshGetMinioClient } = await import('../../src/config/minioConfig');

    expect(() => freshGetMinioClient()).toThrow(
      `Missing required environment variable: ${missingVar}`,
    );
  });

  it('constructs a MinioClient from environment variables with forcePathStyle true by default', async () => {
    setAllRequiredEnv();
    const { getMinioClient: freshGetMinioClient } = await import('../../src/config/minioConfig');

    const client = freshGetMinioClient();

    expect(client).toBeDefined();
    expect(hoisted.mockS3ClientCtor).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: 'https://s3.example.com',
        region: 'ap-southeast-1',
        credentials: { accessKeyId: 'access-key', secretAccessKey: 'secret-key' },
        forcePathStyle: true,
      }),
    );
  });

  it('sets forcePathStyle to false when S3_FORCE_PATH_STYLE is "false"', async () => {
    setAllRequiredEnv();
    process.env.S3_FORCE_PATH_STYLE = 'false';
    const { getMinioClient: freshGetMinioClient } = await import('../../src/config/minioConfig');

    freshGetMinioClient();

    expect(hoisted.mockS3ClientCtor).toHaveBeenCalledWith(
      expect.objectContaining({ forcePathStyle: false }),
    );
  });

  it('returns the same singleton instance on repeated calls without constructing a new client', async () => {
    setAllRequiredEnv();
    const { getMinioClient: freshGetMinioClient } = await import('../../src/config/minioConfig');

    const first = freshGetMinioClient();
    const second = freshGetMinioClient();

    expect(first).toBe(second);
    expect(hoisted.mockS3ClientCtor).toHaveBeenCalledTimes(1);
  });
});

describe('MinioClient.deleteMechanicFiles', () => {
  const url = (key: string) => `https://minio.example.com/my-bucket/${key}`;
  let deleted: string[];
  let listed: Array<{ Prefix: string; ContinuationToken?: string }>;

  // List requests answer from `pages`; deletes are recorded.
  function fakeStorage(
    pages: (input: { Prefix: string; ContinuationToken?: string }) => unknown,
    failingKey?: string,
  ) {
    hoisted.mockSend.mockImplementation(async (command: { input: any }) => {
      if (command.input.Key) {
        if (command.input.Key === failingKey) throw new Error('denied');
        deleted.push(command.input.Key);
        return {};
      }
      listed.push(command.input);
      return pages(command.input);
    });
  }

  beforeEach(() => {
    hoisted.mockSend.mockReset();
    deleted = [];
    listed = [];
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists only this mechanic folders, follows pagination and deletes each object once', async () => {
    fakeStorage(({ Prefix, ContinuationToken }) => {
      if (Prefix !== 'profiles/m-1/') return {};
      return ContinuationToken
        ? { Contents: [{ Key: 'profiles/m-1/2.jpg' }], IsTruncated: false }
        : {
            Contents: [{ Key: 'profiles/m-1/1.jpg' }, {}],
            IsTruncated: true,
            NextContinuationToken: 'next',
          };
    });

    const failed = await new MinioClient(baseConfig).deleteMechanicFiles('m-1', [
      url('profiles/m-1/1.jpg'),
      'not-a-bucket-url',
    ]);

    expect(failed).toEqual([]);
    expect([...new Set(listed.map((l) => l.Prefix))]).toEqual([
      'profiles/m-1/',
      'kyc/selfie/m-1/',
      'kyc/work-video/m-1/',
      'kyc/national-id/m-1/',
    ]);
    expect(deleted).toEqual(['profiles/m-1/1.jpg', 'profiles/m-1/2.jpg']);
  });

  it('still deletes the stored files when listing is denied, and reports the folders', async () => {
    fakeStorage(() => {
      throw new Error('AccessDenied');
    });

    const failed = await new MinioClient(baseConfig).deleteMechanicFiles('m-1', [
      url('kyc/selfie/m-1/1.jpg'),
    ]);

    expect(deleted).toEqual(['kyc/selfie/m-1/1.jpg']);
    expect(failed).toHaveLength(4);
  });

  it('carries on after a failed delete and reports that key', async () => {
    fakeStorage(() => ({}), 'kyc/selfie/m-1/1.jpg');

    const failed = await new MinioClient(baseConfig).deleteMechanicFiles('m-1', [
      url('kyc/selfie/m-1/1.jpg'),
      url('kyc/national-id/m-1/2.jpg'),
    ]);

    expect(failed).toEqual(['kyc/selfie/m-1/1.jpg']);
    expect(deleted).toEqual(['kyc/national-id/m-1/2.jpg']);
  });

  it('refuses an empty mechanic id', async () => {
    await expect(new MinioClient(baseConfig).deleteMechanicFiles('', [])).rejects.toThrow(
      'mechanicId is required',
    );
    expect(hoisted.mockSend).not.toHaveBeenCalled();
  });
});
