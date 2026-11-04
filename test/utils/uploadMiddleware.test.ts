import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

// multer() is mocked so we can capture the `fileFilter` closures passed to it
// and invoke them directly, the way the repo's other middleware tests reach
// into module-private logic without spinning up a real multipart request.
const hoisted = vi.hoisted(() => ({
  configs: [] as any[],
}));

vi.mock('multer', () => {
  const multerFn: any = vi.fn((opts: any) => {
    hoisted.configs.push(opts);
    return { __opts: opts };
  });
  multerFn.memoryStorage = vi.fn(() => ({ __storage: 'memory' }));
  return { default: multerFn };
});

import {
  profileImageUpload,
  documentVideoUpload,
  verifyDocumentUpload,
  handleUploadError,
  handleVideoUploadError,
  handleVerifyDocumentUploadError,
  validateVerifyDocumentSizes,
} from '../../src/utils/uploadMiddleware';

function makeFile(mimetype: string): Express.Multer.File {
  return { mimetype } as Express.Multer.File;
}

function makeRes() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const res = { status } as unknown as Response;
  return { res, status, json };
}

const FAKE_REQ = {} as Request;
const FAKE_NEXT = vi.fn() as unknown as NextFunction;

describe('uploadMiddleware', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // multer() is called once per export at module-load time, in declaration order.
  const [imageConfig, videoConfig, verifyConfig] = hoisted.configs;

  it('constructs all three multer instances with memory storage', () => {
    expect(profileImageUpload).toBeDefined();
    expect(documentVideoUpload).toBeDefined();
    expect(verifyDocumentUpload).toBeDefined();
    expect(imageConfig.storage).toEqual({ __storage: 'memory' });
    expect(imageConfig.limits).toEqual({ fileSize: 5 * 1024 * 1024, files: 1 });
    expect(videoConfig.limits).toEqual({ fileSize: 50 * 1024 * 1024, files: 1 });
    // Shared ceiling across all three /verify-document fields — must be the
    // largest field (work-video), not the image limit, or multer kills valid
    // videos before validateVerifyDocumentSizes ever sees them.
    expect(verifyConfig.limits).toEqual({ fileSize: 50 * 1024 * 1024 });
  });

  describe('profileImageUpload fileFilter', () => {
    it('accepts an allowed image mime type', () => {
      const cb = vi.fn();
      imageConfig.fileFilter(FAKE_REQ, makeFile('image/png'), cb);
      expect(cb).toHaveBeenCalledWith(null, true);
    });

    it('normalizes case and surrounding whitespace before matching', () => {
      const cb = vi.fn();
      imageConfig.fileFilter(FAKE_REQ, makeFile('  IMAGE/JPEG  '), cb);
      expect(cb).toHaveBeenCalledWith(null, true);
    });

    it('rejects a disallowed mime type with a descriptive error', () => {
      const cb = vi.fn();
      imageConfig.fileFilter(FAKE_REQ, makeFile('application/pdf'), cb);
      expect(cb).toHaveBeenCalledTimes(1);
      const err = cb.mock.calls[0][0] as Error;
      expect(err).toBeInstanceOf(Error);
      expect(err.message).toContain('Unsupported image type: application/pdf');
    });
  });

  describe('documentVideoUpload fileFilter', () => {
    it('accepts an allowed video mime type', () => {
      const cb = vi.fn();
      videoConfig.fileFilter(FAKE_REQ, makeFile('video/mp4'), cb);
      expect(cb).toHaveBeenCalledWith(null, true);
    });

    it('rejects a disallowed mime type with a descriptive error', () => {
      const cb = vi.fn();
      videoConfig.fileFilter(FAKE_REQ, makeFile('image/png'), cb);
      expect(cb).toHaveBeenCalledTimes(1);
      const err = cb.mock.calls[0][0] as Error;
      expect(err.message).toContain('Unsupported video type: image/png');
    });
  });

  describe('verifyDocumentUpload fileFilter', () => {
    it('accepts an allowed image mime type', () => {
      const cb = vi.fn();
      verifyConfig.fileFilter(FAKE_REQ, makeFile('image/jpg'), cb);
      expect(cb).toHaveBeenCalledWith(null, true);
    });

    it('accepts an allowed video mime type', () => {
      const cb = vi.fn();
      verifyConfig.fileFilter(FAKE_REQ, makeFile('video/webm'), cb);
      expect(cb).toHaveBeenCalledWith(null, true);
    });

    it('rejects a mime type that is neither an allowed image nor video type', () => {
      const cb = vi.fn();
      verifyConfig.fileFilter(FAKE_REQ, makeFile('application/pdf'), cb);
      expect(cb).toHaveBeenCalledTimes(1);
      const err = cb.mock.calls[0][0] as Error;
      expect(err.message).toContain('Unsupported file type: application/pdf');
    });
  });

  describe('handleUploadError', () => {
    it('reports LIMIT_FILE_SIZE as a 400 with the image size limit in the message', () => {
      const { res, status, json } = makeRes();
      const err = Object.assign(new Error('File too large'), { code: 'LIMIT_FILE_SIZE' });

      handleUploadError(err, FAKE_REQ, res, FAKE_NEXT);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failure',
          code: 'LIMIT_FILE_SIZE',
          message: expect.stringContaining('5.0MB'),
        }),
      );
    });

    it('reports LIMIT_FILE_COUNT as a 400 "only one image" failure', () => {
      const { res, status, json } = makeRes();
      const err = Object.assign(new Error('Too many files'), { code: 'LIMIT_FILE_COUNT' });

      handleUploadError(err, FAKE_REQ, res, FAKE_NEXT);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failure',
          code: 'LIMIT_FILE_COUNT',
          message: 'Only one image file is allowed.',
        }),
      );
    });

    it('reports an unsupported image type as a 400 with UNSUPPORTED_IMAGE_TYPE', () => {
      const { res, status, json } = makeRes();
      const err = new Error('Unsupported image type: application/pdf. Allowed: image/jpeg');

      handleUploadError(err, FAKE_REQ, res, FAKE_NEXT);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'failure', code: 'UNSUPPORTED_IMAGE_TYPE' }),
      );
    });

    it('falls back to a 500 unexpected error and logs it when the error is unrecognized', () => {
      const { res, status, json } = makeRes();
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const err = new Error('disk exploded');

      handleUploadError(err, FAKE_REQ, res, FAKE_NEXT);

      expect(errorSpy).toHaveBeenCalledWith('[uploadMiddleware] Unexpected error:', err);
      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'error',
          code: 'UNEXPECTED_MULTER_ERROR',
          message: 'disk exploded',
        }),
      );
      errorSpy.mockRestore();
    });

    it('uses the generic "Internal server error" message when the error has no message', () => {
      const { res, json } = makeRes();
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const err = Object.assign(new Error(), { message: '' });

      handleUploadError(err, FAKE_REQ, res, FAKE_NEXT);

      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Internal server error' }),
      );
      errorSpy.mockRestore();
    });
  });

  describe('handleVideoUploadError', () => {
    it('reports LIMIT_FILE_SIZE as a 400 with the video size limit in the message', () => {
      const { res, status, json } = makeRes();
      const err = Object.assign(new Error('File too large'), { code: 'LIMIT_FILE_SIZE' });

      handleVideoUploadError(err, FAKE_REQ, res, FAKE_NEXT);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failure',
          code: 'LIMIT_FILE_SIZE',
          message: expect.stringContaining('50MB'),
        }),
      );
    });

    it('reports LIMIT_FILE_COUNT as a 400 "only one video" failure', () => {
      const { res, status, json } = makeRes();
      const err = Object.assign(new Error('Too many files'), { code: 'LIMIT_FILE_COUNT' });

      handleVideoUploadError(err, FAKE_REQ, res, FAKE_NEXT);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failure',
          code: 'LIMIT_FILE_COUNT',
          message: 'Only one video file is allowed.',
        }),
      );
    });

    it('reports an unsupported video type as a 400 with UNSUPPORTED_VIDEO_TYPE', () => {
      const { res, status, json } = makeRes();
      const err = new Error('Unsupported video type: image/png. Allowed: video/mp4');

      handleVideoUploadError(err, FAKE_REQ, res, FAKE_NEXT);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'failure', code: 'UNSUPPORTED_VIDEO_TYPE' }),
      );
    });

    it('falls back to a 500 unexpected error and logs it when the error is unrecognized', () => {
      const { res, status, json } = makeRes();
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const err = new Error('disk exploded');

      handleVideoUploadError(err, FAKE_REQ, res, FAKE_NEXT);

      expect(errorSpy).toHaveBeenCalledWith('[uploadMiddleware] Unexpected video error:', err);
      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'error',
          code: 'UNEXPECTED_MULTER_ERROR',
          message: 'disk exploded',
        }),
      );
      errorSpy.mockRestore();
    });

    it('falls back to UNEXPECTED_MULTER_ERROR when the error carries no multer code', () => {
      const { res, json } = makeRes();
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const err = new Error('');

      handleVideoUploadError(err, FAKE_REQ, res, FAKE_NEXT);

      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'UNEXPECTED_MULTER_ERROR', message: 'Internal server error' }),
      );
      errorSpy.mockRestore();
    });
  });

  describe('handleVerifyDocumentUploadError', () => {
    it('reports LIMIT_FILE_SIZE as a 400 with the 50MB shared ceiling in the message', () => {
      const { res, status, json } = makeRes();
      const err = Object.assign(new Error('File too large'), { code: 'LIMIT_FILE_SIZE' });

      handleVerifyDocumentUploadError(err, FAKE_REQ, res, FAKE_NEXT);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failure',
          code: 'LIMIT_FILE_SIZE',
          message: expect.stringContaining('50MB'),
        }),
      );
    });

    it('reports LIMIT_FILE_COUNT as a 400 "one file per field" failure', () => {
      const { res, status, json } = makeRes();
      const err = Object.assign(new Error('Too many files'), { code: 'LIMIT_FILE_COUNT' });

      handleVerifyDocumentUploadError(err, FAKE_REQ, res, FAKE_NEXT);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'failure',
          code: 'LIMIT_FILE_COUNT',
          message: 'Only one file per field is allowed.',
        }),
      );
    });

    it('reports an unsupported file type as a 400 with UNSUPPORTED_FILE_TYPE', () => {
      const { res, status, json } = makeRes();
      const err = new Error('Unsupported file type: application/pdf. Allowed: image/jpeg, video/mp4');

      handleVerifyDocumentUploadError(err, FAKE_REQ, res, FAKE_NEXT);

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'failure', code: 'UNSUPPORTED_FILE_TYPE' }),
      );
    });

    it('falls back to a 500 unexpected error and logs it when the error is unrecognized', () => {
      const { res, status, json } = makeRes();
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const err = new Error('disk exploded');

      handleVerifyDocumentUploadError(err, FAKE_REQ, res, FAKE_NEXT);

      expect(errorSpy).toHaveBeenCalledWith(
        '[uploadMiddleware] Unexpected verify-document error:',
        err,
      );
      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'error',
          code: 'UNEXPECTED_MULTER_ERROR',
          message: 'disk exploded',
        }),
      );
      errorSpy.mockRestore();
    });
  });

  describe('validateVerifyDocumentSizes', () => {
    function makeMulterFile(size: number): Express.Multer.File {
      return { size } as Express.Multer.File;
    }

    it('calls next() when req.files is absent', () => {
      const { res } = makeRes();
      const req = {} as Request;
      const next = vi.fn();

      validateVerifyDocumentSizes(req, res, next as unknown as NextFunction);

      expect(next).toHaveBeenCalledTimes(1);
    });

    it('calls next() when every field is within its own limit', () => {
      const { res } = makeRes();
      const req = {
        files: {
          selfie: [makeMulterFile(4 * 1024 * 1024)],
          'national-id': [makeMulterFile(5 * 1024 * 1024)],
          'work-video': [makeMulterFile(49 * 1024 * 1024)],
        },
      } as unknown as Request;
      const next = vi.fn();

      validateVerifyDocumentSizes(req, res, next as unknown as NextFunction);

      expect(next).toHaveBeenCalledTimes(1);
    });

    it('rejects a selfie over 5MB with the image message, without calling next()', () => {
      const { res, status, json } = makeRes();
      const req = {
        files: { selfie: [makeMulterFile(6 * 1024 * 1024)] },
      } as unknown as Request;
      const next = vi.fn();

      validateVerifyDocumentSizes(req, res, next as unknown as NextFunction);

      expect(next).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'LIMIT_FILE_SIZE',
          message: expect.stringContaining('5.0MB'),
        }),
      );
    });

    it('rejects a national-id over 5MB with the image message', () => {
      const { res, status, json } = makeRes();
      const req = {
        files: { 'national-id': [makeMulterFile(6 * 1024 * 1024)] },
      } as unknown as Request;
      const next = vi.fn();

      validateVerifyDocumentSizes(req, res, next as unknown as NextFunction);

      expect(next).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining('5.0MB') }),
      );
    });

    it('allows a work-video over 5MB as long as it is under 50MB (the actual bug fixed)', () => {
      const { res, status } = makeRes();
      const req = {
        files: { 'work-video': [makeMulterFile(20 * 1024 * 1024)] },
      } as unknown as Request;
      const next = vi.fn();

      validateVerifyDocumentSizes(req, res, next as unknown as NextFunction);

      expect(next).toHaveBeenCalledTimes(1);
      expect(status).not.toHaveBeenCalled();
    });

    it('rejects a work-video over 50MB with the video message', () => {
      const { res, status, json } = makeRes();
      const req = {
        files: { 'work-video': [makeMulterFile(51 * 1024 * 1024)] },
      } as unknown as Request;
      const next = vi.fn();

      validateVerifyDocumentSizes(req, res, next as unknown as NextFunction);

      expect(next).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'LIMIT_FILE_SIZE',
          message: expect.stringContaining('50MB'),
        }),
      );
    });
  });
});
