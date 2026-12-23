import {
  GoneException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { ErrorCode } from '../common/exceptions/error-codes';

/** Bounds from BE-112: links live between one and five minutes. */
export const MIN_DOCUMENT_LINK_TTL_SECONDS = 60;
export const MAX_DOCUMENT_LINK_TTL_SECONDS = 300;
const DEFAULT_DOCUMENT_LINK_TTL_SECONDS = 120;

export interface DocumentLinkPayload {
  documentId: string;
  userId: string;
  expiresAt: Date;
}

function invalidLink(): UnauthorizedException {
  return new UnauthorizedException({
    code: ErrorCode.DOCUMENT_LINK_INVALID,
    message: 'Invalid document download link',
  });
}

/**
 * Signs and verifies short-lived document download links.
 *
 * The token is `base64url(payload).base64url(HMAC-SHA256(payload))`. The
 * payload binds the link to one document and the user who asked for it, and
 * carries an expiry plus a random nonce, so every request mints a different
 * link and none outlives its TTL. Nothing is stored server side.
 */
@Injectable()
export class DocumentLinkSigningService {
  constructor(private readonly config: ConfigService) {}

  get ttlSeconds(): number {
    const configured = this.config.get<number>(
      'documents.downloadUrlTtlSeconds',
      DEFAULT_DOCUMENT_LINK_TTL_SECONDS,
    );
    return Math.min(
      MAX_DOCUMENT_LINK_TTL_SECONDS,
      Math.max(MIN_DOCUMENT_LINK_TTL_SECONDS, configured),
    );
  }

  sign(
    documentId: string,
    userId: string,
    now = Date.now(),
  ): { token: string; expiresAt: Date } {
    const expiresAt = new Date(now + this.ttlSeconds * 1000);
    const payload = Buffer.from(
      JSON.stringify({
        did: documentId,
        uid: userId,
        exp: Math.floor(expiresAt.getTime() / 1000),
        n: randomBytes(9).toString('base64url'),
      }),
    ).toString('base64url');

    return { token: `${payload}.${this.hmac(payload)}`, expiresAt };
  }

  /**
   * @throws UnauthorizedException (DOCUMENT_LINK_INVALID) for a malformed or
   *   tampered token.
   * @throws GoneException (DOCUMENT_LINK_EXPIRED) once the link has expired.
   */
  verify(token: string, now = Date.now()): DocumentLinkPayload {
    const parts = token.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw invalidLink();

    const [payload, signature] = parts;
    const actual = Buffer.from(signature);
    const expected = Buffer.from(this.hmac(payload));
    if (
      actual.length !== expected.length ||
      !timingSafeEqual(actual, expected)
    ) {
      throw invalidLink();
    }

    let parsed: { did?: unknown; uid?: unknown; exp?: unknown };
    try {
      parsed = JSON.parse(
        Buffer.from(payload, 'base64url').toString('utf8'),
      ) as typeof parsed;
    } catch {
      throw invalidLink();
    }
    if (
      typeof parsed.did !== 'string' ||
      typeof parsed.uid !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      throw invalidLink();
    }

    const expiresAt = new Date(parsed.exp * 1000);
    if (expiresAt.getTime() <= now) {
      throw new GoneException({
        code: ErrorCode.DOCUMENT_LINK_EXPIRED,
        message: 'Document download link has expired; request a new one',
      });
    }

    return { documentId: parsed.did, userId: parsed.uid, expiresAt };
  }

  private hmac(payload: string): string {
    const secret =
      this.config.get<string>('documents.downloadSigningSecret') ??
      this.config.get<string>('jwtSecret');
    if (!secret) {
      throw new Error('Document link signing secret is not configured');
    }
    // The purpose prefix keeps these signatures from being valid anywhere
    // else that signs with the same fallback secret.
    return createHmac('sha256', secret)
      .update(`document-download:${payload}`)
      .digest('base64url');
  }
}
