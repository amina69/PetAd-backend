import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import {
  detectContentType,
  validateUploadFile,
} from './index';
import { UPLOAD_MIME_TYPES } from './upload-rules';

const PDF = Buffer.from('%PDF-1.7 example');
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]);
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00,
]);
const MZ = Buffer.from([0x4d, 0x5a, 0x90, 0x00]);

function upload(
  buffer: Buffer,
  originalname: string,
  mimetype: string,
  size = buffer.length,
) {
  return { buffer, originalname, mimetype, size };
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const response = (error as { getResponse?: () => unknown }).getResponse?.();
  if (typeof response === 'object' && response !== null) {
    return (response as { code?: string }).code;
  }
  return undefined;
}

describe('content-based upload validation', () => {
  it('detects PDF, DOCX, PNG and executable content from bytes', () => {
    expect(detectContentType(PDF)?.mimeType).toBe(UPLOAD_MIME_TYPES.pdf);
    expect(detectContentType(ZIP)?.mimeType).toBe(UPLOAD_MIME_TYPES.docx);
    expect(detectContentType(PNG)?.mimeType).toBe(UPLOAD_MIME_TYPES.png);
    expect(detectContentType(MZ)).toBeNull();
  });

  it('accepts a valid PDF and computes its SHA-256', () => {
    const result = validateUploadFile(
      upload(PDF, 'contract.pdf', UPLOAD_MIME_TYPES.pdf),
      'document',
    );
    expect(result.mimeType).toBe(UPLOAD_MIME_TYPES.pdf);
    expect(result.fileName).toBe('contract.pdf');
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('rejects a .exe renamed to .pdf by content, not extension', () => {
    expect(() =>
      validateUploadFile(upload(MZ, 'invoice.pdf', UPLOAD_MIME_TYPES.pdf)),
    ).toThrow(UnsupportedMediaTypeException);
  });

  it('rejects a declared MIME that disagrees with the bytes', () => {
    expect(() =>
      validateUploadFile(upload(PDF, 'contract.pdf', 'text/html')),
    ).toThrow(UnsupportedMediaTypeException);
  });

  it('rejects a mismatched extension', () => {
    expect(() =>
      validateUploadFile(upload(PDF, 'contract.txt', UPLOAD_MIME_TYPES.pdf)),
    ).toThrow(UnsupportedMediaTypeException);
  });

  it('rejects SVG containing scripts', () => {
    const evilSvg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    expect(() =>
      validateUploadFile(upload(evilSvg, 'x.svg', UPLOAD_MIME_TYPES.svg), 'image'),
    ).toThrow(UnsupportedMediaTypeException);
  });

  it('rejects empty files with EMPTY_FILE', () => {
    try {
      validateUploadFile(
        upload(Buffer.alloc(0), 'empty.pdf', UPLOAD_MIME_TYPES.pdf),
      );
      throw new Error('expected an EMPTY_FILE error');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect(errorCode(error)).toBe('EMPTY_FILE');
    }
  });

  it('rejects oversized files with TOO_LARGE', () => {
    try {
      validateUploadFile(
        upload(PDF, 'big.pdf', UPLOAD_MIME_TYPES.pdf),
        'document',
        4,
      );
      throw new Error('expected a TOO_LARGE error');
    } catch (error) {
      expect(error).toBeInstanceOf(PayloadTooLargeException);
      expect(errorCode(error)).toBe('TOO_LARGE');
    }
  });

  it('neutralises a path traversal filename', () => {
    const result = validateUploadFile(
      upload(PDF, '../../etc/passwd', UPLOAD_MIME_TYPES.pdf),
    );
    expect(result.fileName).toBe('passwd');
    expect(result.fileName).not.toContain('..');
    expect(result.fileName).not.toContain('/');
    expect(result.fileName).not.toContain('\\');
  });
});
