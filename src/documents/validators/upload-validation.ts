import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { sanitizeFileName } from '../../common/pipes/path-safety';
import { detectContentType } from './magic-bytes';
import {
  ALLOWED_EXTENSIONS_BY_MIME,
  isMimeAllowedForKind,
  normalizeMimeType,
  UploadKind,
} from './upload-rules';

export const DEFAULT_MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;

export type UploadErrorCode = 'TOO_LARGE' | 'WRONG_TYPE' | 'EMPTY_FILE';

export class UploadValidationError extends Error {
  constructor(
    public readonly code: UploadErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'UploadValidationError';
  }
}

export function tooLargeError(message = 'File exceeds the maximum allowed size') {
  return new PayloadTooLargeException({ code: 'TOO_LARGE', message });
}

export function wrongTypeError(message = 'File type is not allowed') {
  return new UnsupportedMediaTypeException({ code: 'WRONG_TYPE', message });
}

export function emptyFileError(message = 'File is empty') {
  return new BadRequestException({ code: 'EMPTY_FILE', message });
}

export interface UploadFileInput {
  buffer: Buffer;
  mimetype?: string;
  originalname?: string;
  size?: number;
}

export interface ValidatedUpload {
  fileName: string;
  mimeType: string;
  extension: string;
  size: number;
  sha256: string;
  buffer: Buffer;
}

/**
 * Validates a single file by content. Throws API-specific errors so the
 * frontend `uploadRules` can map `TOO_LARGE`, `WRONG_TYPE` and `EMPTY_FILE`.
 */
export function validateUploadFile(
  file: UploadFileInput,
  kind: UploadKind = 'document',
  maxFileSize: number = DEFAULT_MAX_FILE_SIZE_BYTES,
): ValidatedUpload {
  if (!file || !Buffer.isBuffer(file.buffer)) {
    throw emptyFileError('File contents are required');
  }

  const size = file.buffer.length;
  if (size === 0 || file.size === 0) {
    throw emptyFileError();
  }

  if (size > maxFileSize) {
    throw tooLargeError(
      `File is ${size} bytes; the maximum is ${maxFileSize} bytes`,
    );
  }

  const detected = detectContentType(file.buffer);
  if (!detected) {
    throw wrongTypeError('File contents are not an allowed file type');
  }

  if (!isMimeAllowedForKind(detected.mimeType, kind)) {
    throw wrongTypeError(`File type is not allowed for kind "${kind}"`);
  }

  const declaredMime = normalizeMimeType(file.mimetype);
  if (!declaredMime || declaredMime !== detected.mimeType) {
    throw wrongTypeError('Declared MIME type does not match file contents');
  }

  const fileName = sanitizeFileName(file.originalname ?? '');
  const extension = fileName.includes('.')
    ? (fileName.split('.').pop() ?? '').toLowerCase()
    : '';
  const allowedExtensions = ALLOWED_EXTENSIONS_BY_MIME[detected.mimeType] ?? [];
  // An extensionless name (for example `../../etc/passwd`) is neutralised to
  // its basename by sanitizeFileName; the sniffed content is authoritative.
  if (extension && !allowedExtensions.includes(extension)) {
    throw wrongTypeError('File extension does not match file contents');
  }

  return {
    fileName,
    mimeType: detected.mimeType,
    extension,
    size,
    sha256: crypto.createHash('sha256').update(file.buffer).digest('hex'),
    buffer: file.buffer,
  };
}
