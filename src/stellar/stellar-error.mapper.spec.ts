import { Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import {
  STELLAR_RESULT_CODES,
  StellarErrorMapper,
  StellarException,
  UNKNOWN_STELLAR_ERROR,
  mapStellarError,
  runStellarJobStep,
  scrubStellarSecrets,
  stellarJobError,
} from './stellar-error.mapper';

/** A failed submission, shaped as @stellar/stellar-sdk rejects it. */
function submissionFailure(transaction: string, operations?: string[]) {
  const error = new Error(
    'Transaction submission failed. Server responded: 400 Bad Request',
  );
  return Object.assign(error, {
    name: 'BadResponseError',
    response: {
      type: 'https://stellar.org/horizon-errors/transaction_failed',
      title: 'Transaction Failed',
      status: 400,
      extras: {
        envelope_xdr: 'AAAA...',
        result_codes: { transaction, operations },
      },
    },
  });
}

/** An HTTP failure, shaped as axios (and the SDK's call builders) reject it. */
function httpFailure(status: number, type?: string) {
  return Object.assign(new Error(`Request failed with status ${status}`), {
    response: {
      status,
      data: type ? { type, title: 'x', status } : undefined,
    },
  });
}

function errno(code: string, message = `connect ${code}`) {
  return Object.assign(new Error(message), { code });
}

describe('mapStellarError', () => {
  const table: {
    name: string;
    error: unknown;
    code: string;
    retryable: boolean;
    resultCode: string | null;
  }[] = [
    {
      name: 'tx_bad_seq',
      error: submissionFailure('tx_bad_seq'),
      code: 'STELLAR_BAD_SEQUENCE',
      retryable: true,
      resultCode: 'tx_bad_seq',
    },
    {
      name: 'tx_insufficient_balance',
      error: submissionFailure('tx_insufficient_balance'),
      code: 'STELLAR_INSUFFICIENT_BALANCE',
      retryable: false,
      resultCode: 'tx_insufficient_balance',
    },
    {
      name: 'tx_failed with op_underfunded',
      error: submissionFailure('tx_failed', ['op_underfunded']),
      code: 'STELLAR_UNDERFUNDED',
      retryable: false,
      resultCode: 'op_underfunded',
    },
    {
      name: 'tx_failed with op_no_trust after a successful operation',
      error: submissionFailure('tx_failed', ['op_success', 'op_no_trust']),
      code: 'STELLAR_NO_TRUSTLINE',
      retryable: false,
      resultCode: 'op_no_trust',
    },
    {
      name: 'tx_failed with no recognised operation code',
      error: submissionFailure('tx_failed', ['op_success', 'op_line_full']),
      code: 'STELLAR_TX_FAILED',
      retryable: false,
      resultCode: 'tx_failed',
    },
    {
      name: 'tx_failed alone',
      error: submissionFailure('tx_failed'),
      code: 'STELLAR_TX_FAILED',
      retryable: false,
      resultCode: 'tx_failed',
    },
    {
      name: 'tx_insufficient_fee',
      error: submissionFailure('tx_insufficient_fee'),
      code: 'STELLAR_INSUFFICIENT_FEE',
      retryable: true,
      resultCode: 'tx_insufficient_fee',
    },
    {
      name: 'tx_too_late',
      error: submissionFailure('tx_too_late'),
      code: 'STELLAR_TIMEOUT',
      retryable: true,
      resultCode: 'tx_too_late',
    },
    {
      name: 'tx_bad_auth',
      error: submissionFailure('tx_bad_auth'),
      code: 'STELLAR_BAD_AUTH',
      retryable: false,
      resultCode: 'tx_bad_auth',
    },
    {
      name: 'op_no_destination',
      error: submissionFailure('tx_failed', ['op_no_destination']),
      code: 'STELLAR_ACCOUNT_NOT_FOUND',
      retryable: false,
      resultCode: 'op_no_destination',
    },
    {
      name: 'Horizon 504 timeout problem (axios shape)',
      error: httpFailure(504, 'https://stellar.org/horizon-errors/timeout'),
      code: 'STELLAR_TIMEOUT',
      retryable: true,
      resultCode: 'timeout',
    },
    {
      name: 'client-side timeout (ECONNABORTED)',
      error: errno('ECONNABORTED', 'timeout of 30000ms exceeded'),
      code: 'STELLAR_TIMEOUT',
      retryable: true,
      resultCode: 'ECONNABORTED',
    },
    {
      name: 'ETIMEDOUT',
      error: errno('ETIMEDOUT'),
      code: 'STELLAR_TIMEOUT',
      retryable: true,
      resultCode: 'ETIMEDOUT',
    },
    {
      name: 'Horizon 404 (the paying account does not exist)',
      error: httpFailure(404, 'https://stellar.org/horizon-errors/not_found'),
      code: 'STELLAR_ACCOUNT_NOT_FOUND',
      retryable: false,
      resultCode: 'not_found',
    },
    {
      name: 'HTTP 429',
      error: httpFailure(429),
      code: 'STELLAR_RATE_LIMITED',
      retryable: true,
      resultCode: 'rate_limit_exceeded',
    },
    {
      name: 'HTTP 503',
      error: httpFailure(503),
      code: 'STELLAR_UNAVAILABLE',
      retryable: true,
      resultCode: 'http_503',
    },
    {
      name: 'connection refused',
      error: errno('ECONNREFUSED'),
      code: 'STELLAR_UNAVAILABLE',
      retryable: true,
      resultCode: 'ECONNREFUSED',
    },
    {
      name: 'an unknown transaction code',
      error: submissionFailure('tx_something_new'),
      code: 'STELLAR_ERROR',
      retryable: false,
      resultCode: 'tx_something_new',
    },
    {
      name: 'unknown: a plain Error',
      error: new Error('boom'),
      code: 'STELLAR_ERROR',
      retryable: false,
      resultCode: null,
    },
    {
      name: 'unknown: not an Error at all',
      error: 'boom',
      code: 'STELLAR_ERROR',
      retryable: false,
      resultCode: null,
    },
    {
      name: 'unknown: HTTP 400 without a problem document',
      error: httpFailure(400),
      code: 'STELLAR_ERROR',
      retryable: false,
      resultCode: null,
    },
  ];

  it.each(table)('$name -> $code', ({ error, code, retryable, resultCode }) => {
    const mapped = mapStellarError(error);

    expect(mapped).toBeInstanceOf(StellarException);
    expect(mapped.code).toBe(code);
    expect(mapped.retryable).toBe(retryable);
    expect(mapped.resultCode).toBe(resultCode);
    expect(mapped.getResponse()).toMatchObject({
      code,
      details: { resultCode, retryable },
    });
    expect(typeof mapped.message).toBe('string');
  });

  it('includes the unknown fallback', () => {
    expect(table.some((row) => row.code === UNKNOWN_STELLAR_ERROR.code)).toBe(
      true,
    );
  });

  it.each(Object.entries(STELLAR_RESULT_CODES))(
    '%s maps to its rule',
    (resultCode, rule) => {
      const error = resultCode.startsWith('op_')
        ? submissionFailure('tx_failed', [resultCode])
        : submissionFailure(resultCode);

      expect(mapStellarError(error)).toMatchObject({
        code: rule.code,
        retryable: rule.retryable,
        resultCode,
      });
    },
  );

  it('returns user-safe messages: no account data, no raw Horizon text', () => {
    const secret = 'S' + 'A'.repeat(55);
    const error = submissionFailure('tx_failed', ['op_underfunded']);
    error.message += ` ${secret} GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUV`;

    const mapped = mapStellarError(error);

    expect(mapped.message).not.toContain(secret);
    expect(mapped.message).not.toMatch(/\bG[A-Z2-7]{55}\b/);
    expect(mapped.message).not.toContain('Server responded');
  });

  it('passes a StellarException through unchanged', () => {
    const mapped = mapStellarError(submissionFailure('tx_bad_seq'));
    expect(mapStellarError(mapped)).toBe(mapped);
  });

  it('uses a 4xx status for terminal account problems and 5xx for transient ones', () => {
    expect(
      mapStellarError(
        submissionFailure('tx_failed', ['op_underfunded']),
      ).getStatus(),
    ).toBe(422);
    expect(mapStellarError(errno('ETIMEDOUT')).getStatus()).toBe(504);
    expect(mapStellarError(httpFailure(503)).getStatus()).toBe(503);
  });
});

describe('queue retry policy', () => {
  /**
   * BullMQ's own decision, Job.shouldRetryJob, on a job that still has
   * attempts left. It needs a queue only for its options.
   */
  async function bullmqWouldRetry(error: Error): Promise<boolean> {
    const queue = { opts: {}, toKey: (key: string) => key, keys: {} };
    const job = new Job(
      queue as never,
      'stellar-step',
      {},
      {
        attempts: 5,
        backoff: { type: 'fixed', delay: 10 },
      },
    );
    // shouldRetryJob is private in BullMQ's typings, but it is exactly the
    // decision Worker makes after a failed attempt (bullmq 5.x, job.js):
    // no retry for an UnrecoverableError, whatever `attempts` says. If an
    // upgrade renames it, this test fails loudly rather than passing.
    const decider = job as unknown as {
      shouldRetryJob(err: Error): Promise<[boolean, number]>;
    };
    const [retry] = await decider.shouldRetryJob(error);
    return retry;
  }

  const terminal = [
    submissionFailure('tx_insufficient_balance'),
    submissionFailure('tx_failed', ['op_underfunded']),
    submissionFailure('tx_failed', ['op_no_trust']),
    submissionFailure('tx_failed'),
    new Error('unknown'),
  ];
  const retryable = [
    submissionFailure('tx_bad_seq'),
    submissionFailure('tx_insufficient_fee'),
    errno('ETIMEDOUT'),
    httpFailure(504, 'https://stellar.org/horizon-errors/timeout'),
    httpFailure(503),
  ];

  it.each(terminal.map((e) => [mapStellarError(e).code, e] as const))(
    'never retries a terminal error (%s)',
    async (_code, error) => {
      const jobError = stellarJobError(error);

      expect(jobError).toBeInstanceOf(UnrecoverableError);
      expect((jobError as Error & { cause?: unknown }).cause).toBeInstanceOf(
        StellarException,
      );
      await expect(bullmqWouldRetry(jobError)).resolves.toBe(false);
    },
  );

  it.each(retryable.map((e) => [mapStellarError(e).code, e] as const))(
    'retries a retryable error (%s)',
    async (_code, error) => {
      const jobError = stellarJobError(error);

      expect(jobError).toBeInstanceOf(StellarException);
      expect(jobError).not.toBeInstanceOf(UnrecoverableError);
      await expect(bullmqWouldRetry(jobError)).resolves.toBe(true);
    },
  );

  it('runStellarJobStep applies the policy to a failing step', async () => {
    await expect(
      runStellarJobStep(() =>
        Promise.reject(submissionFailure('tx_failed', ['op_underfunded'])),
      ),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(
      runStellarJobStep(() => Promise.reject(submissionFailure('tx_bad_seq'))),
    ).rejects.toBeInstanceOf(StellarException);
    await expect(runStellarJobStep(() => Promise.resolve(7))).resolves.toBe(7);
  });
});

describe('scrubStellarSecrets', () => {
  const seed = 'SBGWKM3CD4IL47QN6X54N6Y33T3JDNVI6AIJ6CD5IM47HG3IG4O36XCU';

  it('blanks secret seeds wherever they appear', () => {
    expect(scrubStellarSecrets(`seed=${seed};`)).toBe('seed=[REDACTED];');
    expect(scrubStellarSecrets({ note: [`x ${seed}`] })).toEqual({
      note: ['x [REDACTED]'],
    });
  });

  it('blanks credential-named fields whole', () => {
    expect(
      scrubStellarSecrets({
        secret: 'anything',
        stellarSecretEncrypted: 'ciphertext',
        headers: { Authorization: 'Bearer abc' },
        extras: { result_codes: { transaction: 'tx_failed' } },
      }),
    ).toEqual({
      secret: '[REDACTED]',
      stellarSecretEncrypted: '[REDACTED]',
      headers: { Authorization: '[REDACTED]' },
      extras: { result_codes: { transaction: 'tx_failed' } },
    });
  });

  it('leaves public keys and result codes alone', () => {
    const publicKey =
      'GBGWKM3CD4IL47QN6X54N6Y33T3JDNVI6AIJ6CD5IM47HG3IG4O36XCU';
    expect(scrubStellarSecrets(publicKey)).toBe(publicKey);
  });

  it('survives cycles and depth', () => {
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    expect(() => scrubStellarSecrets(cyclic)).not.toThrow();
  });
});

describe('StellarErrorMapper', () => {
  it('logs the raw response at debug level with secrets scrubbed', () => {
    const debug = jest
      .spyOn(Logger.prototype, 'debug')
      .mockImplementation(() => undefined);
    const seed = 'SBGWKM3CD4IL47QN6X54N6Y33T3JDNVI6AIJ6CD5IM47HG3IG4O36XCU';
    const error = submissionFailure('tx_failed', ['op_underfunded']);
    Object.assign(error, {
      config: { headers: { Authorization: 'Bearer abc' }, data: seed },
    });
    (error.response.extras as Record<string, unknown>).memo = seed;

    const mapped = new StellarErrorMapper().map(error, 'escrow.fund');

    expect(mapped.code).toBe('STELLAR_UNDERFUNDED');
    expect(debug).toHaveBeenCalledTimes(1);
    const line = String(debug.mock.calls[0][0]);
    expect(line).toContain('op_underfunded');
    expect(line).toContain('escrow.fund');
    expect(line).not.toContain(seed);
    // The HTTP client's config (headers, request body) is never logged.
    expect(line).not.toContain('Bearer abc');
    debug.mockRestore();
  });
});
