import { GoneException, UnauthorizedException } from '@nestjs/common';
import { DocumentLinkSigningService } from './document-link-signing.service';

function service(values: Record<string, unknown> = {}) {
  const config = {
    get: jest.fn((key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
    ),
  };
  return new DocumentLinkSigningService(config as never);
}

const SECRET = { jwtSecret: 'test-secret-that-is-long-enough-for-hmac' };

function responseCode(error: unknown): string | undefined {
  return ((error as UnauthorizedException).getResponse() as { code?: string })
    .code;
}

describe('DocumentLinkSigningService', () => {
  const now = Date.UTC(2026, 11, 23, 12, 0, 0);

  it('round-trips the document and requester', () => {
    const links = service(SECRET);
    const { token, expiresAt } = links.sign('doc-1', 'user-1', now);

    expect(links.verify(token, now + 1_000)).toEqual({
      documentId: 'doc-1',
      userId: 'user-1',
      expiresAt,
    });
  });

  it('issues a different link on every request', () => {
    const links = service(SECRET);
    const first = links.sign('doc-1', 'user-1', now).token;
    const second = links.sign('doc-1', 'user-1', now).token;
    expect(first).not.toBe(second);
  });

  it.each([
    [undefined, 120],
    [30, 60],
    [200, 200],
    [3600, 300],
  ])('clamps a configured TTL of %p seconds to %p', (configured, expected) => {
    const links = service({
      ...SECRET,
      ...(configured === undefined
        ? {}
        : { 'documents.downloadUrlTtlSeconds': configured }),
    });
    const { expiresAt } = links.sign('doc-1', 'user-1', now);
    expect(links.ttlSeconds).toBe(expected);
    expect(expiresAt.getTime()).toBe(now + expected * 1000);
  });

  it('rejects an expired link with 410 DOCUMENT_LINK_EXPIRED, and keeps rejecting it', () => {
    const links = service({
      ...SECRET,
      'documents.downloadUrlTtlSeconds': 60,
    });
    const { token } = links.sign('doc-1', 'user-1', now);

    expect(() => links.verify(token, now + 59_000)).not.toThrow();
    for (const later of [now + 60_000, now + 61_000, now + 3_600_000]) {
      const error = (() => {
        try {
          links.verify(token, later);
        } catch (caught) {
          return caught;
        }
        return undefined;
      })();
      expect(error).toBeInstanceOf(GoneException);
      expect(responseCode(error)).toBe('DOCUMENT_LINK_EXPIRED');
    }
  });

  it.each([
    ['garbage', 'not-a-token'],
    ['empty signature', 'abc.'],
    ['three parts', 'a.b.c'],
  ])('rejects %s with 401 DOCUMENT_LINK_INVALID', (_label, token) => {
    expect(() => service(SECRET).verify(token, now)).toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a link whose payload was edited', () => {
    const links = service(SECRET);
    const { token } = links.sign('doc-1', 'user-1', now);
    const [, signature] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ did: 'doc-2', uid: 'user-1', exp: now / 1000 + 120 }),
    ).toString('base64url');

    let error: unknown;
    try {
      links.verify(`${forged}.${signature}`, now);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(UnauthorizedException);
    expect(responseCode(error)).toBe('DOCUMENT_LINK_INVALID');
  });

  it('rejects a link signed with another secret', () => {
    const { token } = service({
      jwtSecret: 'another-secret-that-is-long-enough-too',
    }).sign('doc-1', 'user-1', now);
    expect(() => service(SECRET).verify(token, now)).toThrow(
      UnauthorizedException,
    );
  });

  it('prefers the dedicated signing secret over the JWT secret', () => {
    const dedicated = service({
      ...SECRET,
      'documents.downloadSigningSecret': 'dedicated-document-signing-secret!!',
    });
    const { token } = dedicated.sign('doc-1', 'user-1', now);
    expect(() => service(SECRET).verify(token, now)).toThrow(
      UnauthorizedException,
    );
    expect(dedicated.verify(token, now).documentId).toBe('doc-1');
  });
});
