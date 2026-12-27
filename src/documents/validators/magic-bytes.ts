import { UPLOAD_MIME_TYPES, UploadMimeType } from './upload-rules';

export interface DetectedContentType {
  mimeType: UploadMimeType;
  extension: string;
}

const PDF_MAGIC = Buffer.from('%PDF-', 'ascii');
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const GIF87A_MAGIC = Buffer.from('GIF87a', 'ascii');
const GIF89A_MAGIC = Buffer.from('GIF89a', 'ascii');
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

/** Executable / script / encrypted-container signatures that are never files. */
const DANGEROUS_MAGIC: readonly { magic: Buffer; label: string }[] = [
  { magic: Buffer.from([0x4d, 0x5a]), label: 'Windows executable' }, // MZ
  { magic: Buffer.from([0x7f, 0x45, 0x4c, 0x46]), label: 'ELF executable' },
  { magic: Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), label: 'OLE/encrypted container' },
  { magic: Buffer.from('#!', 'ascii'), label: 'script' },
];

function startsWith(buffer: Buffer, magic: Buffer): boolean {
  return buffer.length >= magic.length && buffer.subarray(0, magic.length).equals(magic);
}

function isZipEncrypted(buffer: Buffer): boolean {
  // General purpose bit flag bit 0 marks an encrypted ZIP entry.
  return buffer.length > 6 && (buffer[6] & 0x01) === 1;
}

function looksLikeSvg(buffer: Buffer): boolean {
  const head = buffer
    .subarray(0, Math.min(buffer.length, 4096))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart()
    .toLowerCase();
  return (
    head.startsWith('<svg') ||
    (head.startsWith('<?xml') && head.includes('<svg'))
  );
}

/** Rejects SVG payloads that contain scripts or active content. */
export function isSvgSafe(buffer: Buffer): boolean {
  const text = buffer.toString('utf8').toLowerCase();
  const dangerousPatterns = [
    /<\s*script\b/,
    /<\s*foreignobject\b/,
    /<\s*iframe\b/,
    /<\s*object\b/,
    /<\s*embed\b/,
    /\son[a-z]+\s*=/,
    /javascript\s*:/,
    /data\s*:\s*text\/html/,
    /<\?xml-stylesheet\b/,
  ];
  return !dangerousPatterns.some((pattern) => pattern.test(text));
}

/**
 * Sniffs the real content type from the file bytes. The declared MIME type
 * and the file extension are never trusted on their own.
 */
export function detectContentType(
  buffer: Buffer,
): DetectedContentType | null {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return null;
  }

  for (const { magic } of DANGEROUS_MAGIC) {
    if (startsWith(buffer, magic)) return null;
  }

  if (startsWith(buffer, PDF_MAGIC)) {
    return { mimeType: UPLOAD_MIME_TYPES.pdf, extension: 'pdf' };
  }
  if (startsWith(buffer, PNG_MAGIC)) {
    return { mimeType: UPLOAD_MIME_TYPES.png, extension: 'png' };
  }
  if (startsWith(buffer, JPEG_MAGIC)) {
    return { mimeType: UPLOAD_MIME_TYPES.jpeg, extension: 'jpg' };
  }
  if (startsWith(buffer, GIF87A_MAGIC) || startsWith(buffer, GIF89A_MAGIC)) {
    return { mimeType: UPLOAD_MIME_TYPES.gif, extension: 'gif' };
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mimeType: UPLOAD_MIME_TYPES.webp, extension: 'webp' };
  }
  if (startsWith(buffer, ZIP_MAGIC)) {
    // A DOCX is a ZIP container. Encrypted ZIP/DOCX payloads are rejected.
    if (isZipEncrypted(buffer)) {
      return null;
    }
    return { mimeType: UPLOAD_MIME_TYPES.docx, extension: 'docx' };
  }
  if (looksLikeSvg(buffer)) {
    return isSvgSafe(buffer)
      ? { mimeType: UPLOAD_MIME_TYPES.svg, extension: 'svg' }
      : null;
  }

  return null;
}
