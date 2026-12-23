import { DocumentKind } from '@prisma/client';

/**
 * Kinds accepted by the upload validator. `document` and `image` mirror the
 * frontend `uploadRules` groups; the DocumentKind values are used for
 * documents created through the generic document flow.
 */
export type UploadKind = 'document' | 'image' | DocumentKind;

export const UPLOAD_MIME_TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
} as const;

export type UploadMimeType =
  (typeof UPLOAD_MIME_TYPES)[keyof typeof UPLOAD_MIME_TYPES];

const DOCUMENT_MIMES: readonly UploadMimeType[] = [
  UPLOAD_MIME_TYPES.pdf,
  UPLOAD_MIME_TYPES.docx,
];

const IMAGE_MIMES: readonly UploadMimeType[] = [
  UPLOAD_MIME_TYPES.png,
  UPLOAD_MIME_TYPES.jpeg,
  UPLOAD_MIME_TYPES.webp,
  UPLOAD_MIME_TYPES.gif,
  UPLOAD_MIME_TYPES.svg,
];

/** Allowed content types per upload kind (allowlist, never a denylist). */
export const ALLOWED_MIME_TYPES_BY_KIND: Record<string, readonly UploadMimeType[]> = {
  document: DOCUMENT_MIMES,
  image: IMAGE_MIMES,
  [DocumentKind.ID]: [...DOCUMENT_MIMES, UPLOAD_MIME_TYPES.png, UPLOAD_MIME_TYPES.jpeg],
  [DocumentKind.PROOF_OF_ADDRESS]: [
    ...DOCUMENT_MIMES,
    UPLOAD_MIME_TYPES.png,
    UPLOAD_MIME_TYPES.jpeg,
  ],
  [DocumentKind.VACCINATION]: [
    ...DOCUMENT_MIMES,
    UPLOAD_MIME_TYPES.png,
    UPLOAD_MIME_TYPES.jpeg,
  ],
  [DocumentKind.EVIDENCE]: [...DOCUMENT_MIMES, ...IMAGE_MIMES],
  [DocumentKind.MESSAGE_ATTACHMENT]: [...DOCUMENT_MIMES, ...IMAGE_MIMES],
  [DocumentKind.OTHER]: [...DOCUMENT_MIMES, ...IMAGE_MIMES],
};

export const ALLOWED_EXTENSIONS_BY_MIME: Record<string, readonly string[]> = {
  [UPLOAD_MIME_TYPES.pdf]: ['pdf'],
  [UPLOAD_MIME_TYPES.docx]: ['docx'],
  [UPLOAD_MIME_TYPES.png]: ['png'],
  [UPLOAD_MIME_TYPES.jpeg]: ['jpg', 'jpeg'],
  [UPLOAD_MIME_TYPES.webp]: ['webp'],
  [UPLOAD_MIME_TYPES.gif]: ['gif'],
  [UPLOAD_MIME_TYPES.svg]: ['svg'],
};

export function normalizeMimeType(mimeType: string | undefined): string {
  if (!mimeType) return '';
  const normalized = mimeType.split(';')[0].trim().toLowerCase();
  return normalized === 'image/jpg' ? UPLOAD_MIME_TYPES.jpeg : normalized;
}

export function isMimeAllowedForKind(
  mimeType: string,
  kind: UploadKind = 'document',
): boolean {
  const allowed = ALLOWED_MIME_TYPES_BY_KIND[kind] ?? DOCUMENT_MIMES;
  return allowed.includes(mimeType as UploadMimeType);
}
