import { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { ApiResponse } from './responseUtiles';

const MAX_IMAGE_FILE_SIZE = 5 * 1024 * 1024;
const MAX_VIDEO_FILE_SIZE = 50 * 1024 * 1024;

const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png']);
const ALLOWED_VIDEO_MIME_TYPES = new Set(['video/mp4', 'video/quicktime', 'video/webm']);

function validateFileType(mimetype: string, allowed: Set<string>): boolean {
  return allowed.has(mimetype.toLowerCase().trim());
}

const storage = multer.memoryStorage();

const imageFileFilter: multer.Options['fileFilter'] = (_req, file, cb) => {
  if (!validateFileType(file.mimetype, ALLOWED_IMAGE_MIME_TYPES)) {
    const error = new Error(
      `Unsupported image type: ${file.mimetype}. Allowed: ${[...ALLOWED_IMAGE_MIME_TYPES].join(', ')}`,
    );
    return cb(error);
  }

  cb(null, true);
};

const videoFileFilter: multer.Options['fileFilter'] = (_req, file, cb) => {
  if (!validateFileType(file.mimetype, ALLOWED_VIDEO_MIME_TYPES)) {
    const error = new Error(
      `Unsupported video type: ${file.mimetype}. Allowed: ${[...ALLOWED_VIDEO_MIME_TYPES].join(', ')}`,
    );
    return cb(error);
  }

  cb(null, true);
};

export const profileImageUpload = multer({
  storage,
  limits: {
    fileSize: MAX_IMAGE_FILE_SIZE,
    files: 1,
  },
  fileFilter: imageFileFilter,
});

export const documentVideoUpload = multer({
  storage,
  limits: {
    fileSize: MAX_VIDEO_FILE_SIZE,
    files: 1,
  },
  fileFilter: videoFileFilter,
});

// multer has no per-field fileSize limit across a single .fields() call, so
// this must be set to the largest of the three fields (work-video) or valid
// videos up to 50MB get killed early. The real per-field caps — 5MB for
// selfie/national-id, 50MB for work-video — are enforced afterwards by
// validateVerifyDocumentSizes below.
export const verifyDocumentUpload = multer({
  storage,
  limits: {
    fileSize: MAX_VIDEO_FILE_SIZE,
  },
  fileFilter: (_req, file, cb) => {
    const isImage = validateFileType(file.mimetype, ALLOWED_IMAGE_MIME_TYPES);
    const isVideo = validateFileType(file.mimetype, ALLOWED_VIDEO_MIME_TYPES);
    if (!isImage && !isVideo) {
      const error = new Error(
        `Unsupported file type: ${file.mimetype}. Allowed: ${[...ALLOWED_IMAGE_MIME_TYPES, ...ALLOWED_VIDEO_MIME_TYPES].join(', ')}`,
      );
      return cb(error);
    }
    cb(null, true);
  },
});

const VERIFY_DOCUMENT_IMAGE_FIELDS = new Set(['selfie', 'national-id']);

// Runs after verifyDocumentUpload.fields(...) + handleVerifyDocumentUploadError
// to enforce the real per-field size caps that multer's single shared limit
// above can't express.
export function validateVerifyDocumentSizes(req: Request, res: Response, next: NextFunction): void {
  const files = req.files as Record<string, Express.Multer.File[]> | undefined;
  if (!files) return next();

  for (const [field, fieldFiles] of Object.entries(files)) {
    for (const file of fieldFiles) {
      if (VERIFY_DOCUMENT_IMAGE_FIELDS.has(field) && file.size > MAX_IMAGE_FILE_SIZE) {
        const sizeMB = (MAX_IMAGE_FILE_SIZE / (1024 * 1024)).toFixed(1);
        ApiResponse.failure(res, `Image too large. Maximum size is ${sizeMB}MB.`, LIMIT_ERROR, 400);
        return;
      }
      if (field === 'work-video' && file.size > MAX_VIDEO_FILE_SIZE) {
        const sizeMB = (MAX_VIDEO_FILE_SIZE / (1024 * 1024)).toFixed(0);
        ApiResponse.failure(res, `Video too large. Maximum size is ${sizeMB}MB.`, LIMIT_ERROR, 400);
        return;
      }
    }
  }

  next();
}

const LIMIT_ERROR = 'LIMIT_FILE_SIZE';
const UNEXPECTED_ERROR = 'UNEXPECTED_MULTER_ERROR';

export function handleUploadError(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const code = (err as multer.MulterError).code || 'UNEXPECTED_MULTER_ERROR';

  if (code === LIMIT_ERROR) {
    const sizeMB = (MAX_IMAGE_FILE_SIZE / (1024 * 1024)).toFixed(1);
    ApiResponse.failure(res, `Image too large. Maximum size is ${sizeMB}MB.`, code, 400);
    return;
  }

  if (code === 'LIMIT_FILE_COUNT') {
    ApiResponse.failure(res, 'Only one image file is allowed.', code, 400);
    return;
  }

  if (err.message && err.message.includes('Unsupported image type')) {
    ApiResponse.failure(res, err.message, 'UNSUPPORTED_IMAGE_TYPE', 400);
    return;
  }

  console.error('[uploadMiddleware] Unexpected error:', err);
  ApiResponse.error(res, err.message || 'Internal server error', UNEXPECTED_ERROR, 500);
}

export function handleVideoUploadError(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const code = (err as multer.MulterError).code || 'UNEXPECTED_MULTER_ERROR';

  if (code === LIMIT_ERROR) {
    const sizeMB = (MAX_VIDEO_FILE_SIZE / (1024 * 1024)).toFixed(0);
    ApiResponse.failure(res, `Video too large. Maximum size is ${sizeMB}MB.`, code, 400);
    return;
  }

  if (code === 'LIMIT_FILE_COUNT') {
    ApiResponse.failure(res, 'Only one video file is allowed.', code, 400);
    return;
  }

  if (err.message && err.message.includes('Unsupported video type')) {
    ApiResponse.failure(res, err.message, 'UNSUPPORTED_VIDEO_TYPE', 400);
    return;
  }

  console.error('[uploadMiddleware] Unexpected video error:', err);
  ApiResponse.error(res, err.message || 'Internal server error', UNEXPECTED_ERROR, 500);
}

// For the /verify-document route (verifyDocumentUpload.fields(...)). Multer's
// own limit only fires past the shared 50MB ceiling (an outright huge file,
// of any field) — the correct per-field 5MB/50MB messages come from
// validateVerifyDocumentSizes, which runs after this and after multer has
// already let the file through.
export function handleVerifyDocumentUploadError(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const code = (err as multer.MulterError).code || 'UNEXPECTED_MULTER_ERROR';

  if (code === LIMIT_ERROR) {
    const sizeMB = (MAX_VIDEO_FILE_SIZE / (1024 * 1024)).toFixed(0);
    ApiResponse.failure(res, `Video too large. Maximum size is ${sizeMB}MB.`, code, 400);
    return;
  }

  if (code === 'LIMIT_FILE_COUNT') {
    ApiResponse.failure(res, 'Only one file per field is allowed.', code, 400);
    return;
  }

  if (err.message && err.message.includes('Unsupported file type')) {
    ApiResponse.failure(res, err.message, 'UNSUPPORTED_FILE_TYPE', 400);
    return;
  }

  console.error('[uploadMiddleware] Unexpected verify-document error:', err);
  ApiResponse.error(res, err.message || 'Internal server error', UNEXPECTED_ERROR, 500);
}
