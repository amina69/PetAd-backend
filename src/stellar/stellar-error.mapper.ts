import { Injectable, Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { AppException } from '../common/exceptions/app.exception';
import { ERROR_CODE_STATUS, ErrorCode } from '../common/exceptions/error-codes';

/**
 * A Stellar failure, translated into a stable error code, a message that is
 * safe to show a user, and whether trying again can succeed.
 *
 * `resultCode` is the Horizon result code that decided the mapping (for
 * example `op_underfunded`), kept for logs and support; it never carries
 * account data.
 */
export class StellarException extends AppException {
  constructor(
    code: StellarErrorCode,
    message: string,
    public readonly retryable: boolean,
    public readonly resultCode: string | null,
  ) {
    super(code, message, ERROR_CODE_STATUS[code], { resultCode, retryable });
    this.name = 'StellarException';
  }
}

export type StellarErrorCode = Extract<ErrorCode, `STELLAR_${string}`>;

interface StellarErrorRule {
  code: StellarErrorCode;
  retryable: boolean;
  message: string;
}

/**
 * Horizon result codes, transaction-level (`tx_*`) and operation-level
 * (`op_*`), and what each means for us. Retryable means a later attempt can
 * succeed without anyone changing anything: the sequence number or fee is
 * rebuilt, the network catches up. Terminal means the same request will keep
 * failing until a person acts (funds the account, adds a trustline), so
 * retrying only wastes fees and time.
 */
export const STELLAR_RESULT_CODES: Readonly<Record<string, StellarErrorRule>> =
  {
    tx_bad_seq: {
      code: 'STELLAR_BAD_SEQUENCE',
      retryable: true,
      message:
        'The transaction was out of date with the network and will be retried.',
    },
    tx_insufficient_fee: {
      code: 'STELLAR_INSUFFICIENT_FEE',
      retryable: true,
      message:
        'The network is busy and the transaction fee was too low; it will be retried.',
    },
    tx_too_late: {
      code: 'STELLAR_TIMEOUT',
      retryable: true,
      message:
        'The transaction expired before the network accepted it; it will be retried.',
    },
    tx_insufficient_balance: {
      code: 'STELLAR_INSUFFICIENT_BALANCE',
      retryable: false,
      message:
        'The paying account does not have enough XLM to cover this transaction and its reserve.',
    },
    op_underfunded: {
      code: 'STELLAR_UNDERFUNDED',
      retryable: false,
      message:
        'The paying account does not hold enough of the asset for this payment.',
    },
    op_low_reserve: {
      code: 'STELLAR_INSUFFICIENT_BALANCE',
      retryable: false,
      message:
        'The account would fall below its minimum XLM reserve after this operation.',
    },
    op_no_trust: {
      code: 'STELLAR_NO_TRUSTLINE',
      retryable: false,
      message: 'The receiving account does not accept this asset yet.',
    },
    op_src_no_trust: {
      code: 'STELLAR_NO_TRUSTLINE',
      retryable: false,
      message: 'The paying account does not hold a trustline for this asset.',
    },
    op_no_destination: {
      code: 'STELLAR_ACCOUNT_NOT_FOUND',
      retryable: false,
      message: 'The receiving Stellar account does not exist.',
    },
    tx_no_source_account: {
      code: 'STELLAR_ACCOUNT_NOT_FOUND',
      retryable: false,
      message: 'The paying Stellar account does not exist.',
    },
    tx_bad_auth: {
      code: 'STELLAR_BAD_AUTH',
      retryable: false,
      message:
        'The transaction was not signed by the keys the account requires.',
    },
    tx_bad_auth_extra: {
      code: 'STELLAR_BAD_AUTH',
      retryable: false,
      message: 'The transaction carried signatures the account does not use.',
    },
    op_bad_auth: {
      code: 'STELLAR_BAD_AUTH',
      retryable: false,
      message: 'An operation was not signed by the keys the account requires.',
    },
    tx_failed: {
      code: 'STELLAR_TX_FAILED',
      retryable: false,
      message: 'The Stellar network rejected the transaction.',
    },
  };

const TIMEOUT: StellarErrorRule = {
  code: 'STELLAR_TIMEOUT',
  retryable: true,
  message:
    'The Stellar network did not answer in time. The transaction may still succeed; it will be checked and retried.',
};
const ACCOUNT_NOT_FOUND: StellarErrorRule = {
  code: 'STELLAR_ACCOUNT_NOT_FOUND',
  retryable: false,
  message: 'The Stellar account does not exist.',
};
const RATE_LIMITED: StellarErrorRule = {
  code: 'STELLAR_RATE_LIMITED',
  retryable: true,
  message: 'The Stellar network is rate limiting requests; it will be retried.',
};
const UNAVAILABLE: StellarErrorRule = {
  code: 'STELLAR_UNAVAILABLE',
  retryable: true,
  message:
    'The Stellar network is temporarily unavailable; it will be retried.',
};
/**
 * Anything we do not recognise. It is terminal on purpose: an unknown
 * failure on a money movement must reach a person rather than be replayed
 * blindly by the queue.
 */
export const UNKNOWN_STELLAR_ERROR: StellarErrorRule = {
  code: 'STELLAR_ERROR',
  retryable: false,
  message: 'The Stellar transaction could not be completed.',
};

/** Network-level error codes (Node and axios) that mean "no answer". */
const TIMEOUT_ERRNOS = new Set([
  'ECONNABORTED',
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
]);
const UNAVAILABLE_ERRNOS = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
]);

/** A Horizon problem document (https://developers.stellar.org/docs/data/horizon/api-reference/errors/response). */
interface HorizonProblem {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  extras?: {
    result_codes?: { transaction?: string; operations?: string[] };
    [key: string]: unknown;
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

/**
 * Finds the Horizon problem document and HTTP status in whatever the SDK or
 * HTTP client threw. The SDK puts the problem document directly on
 * `error.response` for a failed submission, and under `error.response.data`
 * elsewhere (as does axios).
 */
export function extractHorizonProblem(error: unknown): {
  problem: HorizonProblem | null;
  status: number | null;
} {
  if (!isObject(error)) {
    return { problem: null, status: null };
  }
  const response = isObject(error.response) ? error.response : null;
  const candidates = [response?.data, response, error.data, error];
  for (const candidate of candidates) {
    if (
      isObject(candidate) &&
      (isObject(candidate.extras) ||
        (typeof candidate.type === 'string' &&
          candidate.type.includes('horizon-errors')))
    ) {
      const problem = candidate as HorizonProblem;
      const status =
        typeof problem.status === 'number'
          ? problem.status
          : typeof response?.status === 'number'
            ? response.status
            : null;
      return { problem, status };
    }
  }
  const status = typeof response?.status === 'number' ? response.status : null;
  return { problem: null, status };
}

function ruleFor(error: unknown): {
  rule: StellarErrorRule;
  resultCode: string | null;
} {
  const { problem, status } = extractHorizonProblem(error);
  const codes = problem?.extras?.result_codes;

  // An operation's code says why a failed transaction failed, so it is more
  // specific than the transaction-level tx_failed.
  for (const op of codes?.operations ?? []) {
    if (op !== 'op_success' && STELLAR_RESULT_CODES[op]) {
      return { rule: STELLAR_RESULT_CODES[op], resultCode: op };
    }
  }
  const tx = codes?.transaction;
  if (tx && STELLAR_RESULT_CODES[tx]) {
    return { rule: STELLAR_RESULT_CODES[tx], resultCode: tx };
  }
  if (tx) {
    return { rule: UNKNOWN_STELLAR_ERROR, resultCode: tx };
  }

  if (problem?.type?.endsWith('/timeout') || status === 504) {
    return { rule: TIMEOUT, resultCode: 'timeout' };
  }
  if (status === 404 || problem?.type?.endsWith('/not_found')) {
    // The gateway turns a missing account or transaction it looked up into
    // null; a 404 that still surfaces is the paying account, loaded to build
    // a transaction.
    return { rule: ACCOUNT_NOT_FOUND, resultCode: 'not_found' };
  }
  if (status === 429 || problem?.type?.endsWith('/rate_limit_exceeded')) {
    return { rule: RATE_LIMITED, resultCode: 'rate_limit_exceeded' };
  }
  if (status !== null && status >= 500) {
    return { rule: UNAVAILABLE, resultCode: `http_${status}` };
  }

  const errno =
    isObject(error) && typeof error.code === 'string' ? error.code : '';
  const message =
    isObject(error) && typeof error.message === 'string' ? error.message : '';
  if (TIMEOUT_ERRNOS.has(errno) || /timeout|timed out/i.test(message)) {
    return { rule: TIMEOUT, resultCode: errno || 'timeout' };
  }
  if (UNAVAILABLE_ERRNOS.has(errno)) {
    return { rule: UNAVAILABLE, resultCode: errno };
  }
  return { rule: UNKNOWN_STELLAR_ERROR, resultCode: null };
}

/**
 * Translates anything a Stellar call threw into a StellarException. An
 * error that already is one passes through unchanged.
 */
export function mapStellarError(error: unknown): StellarException {
  if (error instanceof StellarException) {
    return error;
  }
  const { rule, resultCode } = ruleFor(error);
  return new StellarException(
    rule.code,
    rule.message,
    rule.retryable,
    resultCode,
  );
}

const REDACTED = '[REDACTED]';
/** A Stellar secret seed: "S" and 55 more base32 characters. */
const SECRET_SEED = /\bS[A-Z2-7]{55}\b/g;
/** Field names whose values are credentials, whatever they contain. */
const SECRET_KEYS =
  /^(secret|secretkey|secret_key|seed|privatekey|private_key|password|passphrase|authorization|cookie|token|apikey|api_key|x-api-key|stellarsecretencrypted|stellar_secret_encrypted)$/i;

/**
 * A deep copy of `value` that is safe to log: secret seeds are blanked
 * wherever they appear, and credential-named fields are blanked whole.
 * Circular references and depth beyond 8 are cut, not followed.
 */
export function scrubStellarSecrets(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') {
    return value.replace(SECRET_SEED, REDACTED);
  }
  if (!isObject(value)) {
    return value;
  }
  if (depth >= 8) {
    return '[Truncated]';
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubStellarSecrets(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    out[key] = SECRET_KEYS.test(key)
      ? REDACTED
      : scrubStellarSecrets(inner, depth + 1);
  }
  return out;
}

/** What is worth logging from a raw error: never the HTTP client's config. */
function rawForLog(error: unknown): unknown {
  if (!isObject(error)) {
    return { error: String(error) };
  }
  const { problem, status } = extractHorizonProblem(error);
  return {
    name: typeof error.name === 'string' ? error.name : undefined,
    message: typeof error.message === 'string' ? error.message : undefined,
    code: typeof error.code === 'string' ? error.code : undefined,
    status,
    problem,
  };
}

/**
 * The error a queue processor should throw for a failed Stellar call.
 *
 * A terminal failure becomes a BullMQ UnrecoverableError, which BullMQ
 * never retries whatever the job's `attempts`; a retryable one is thrown as
 * is and retried with the job's backoff. The StellarException stays
 * available as `cause`.
 */
export function stellarJobError(error: unknown): Error {
  const mapped = mapStellarError(error);
  if (mapped.retryable) {
    return mapped;
  }
  const terminal = new UnrecoverableError(`${mapped.code}: ${mapped.message}`);
  (terminal as Error & { cause?: unknown }).cause = mapped;
  return terminal;
}

/**
 * Runs a Stellar step inside a queue processor, so that its failures follow
 * the retry policy above.
 */
export async function runStellarJobStep<T>(
  step: () => Promise<T>,
  mapper?: StellarErrorMapper,
): Promise<T> {
  try {
    return await step();
  } catch (error) {
    if (mapper) {
      mapper.map(error);
    }
    throw stellarJobError(error);
  }
}

@Injectable()
export class StellarErrorMapper {
  private readonly logger = new Logger(StellarErrorMapper.name);

  /**
   * Maps the error and logs the raw response at debug level, with secrets
   * scrubbed, so the original Horizon answer is there when debugging and
   * never in normal logs.
   */
  map(error: unknown, context?: string): StellarException {
    const mapped = mapStellarError(error);
    this.logger.debug(
      JSON.stringify({
        context,
        code: mapped.code,
        resultCode: mapped.resultCode,
        retryable: mapped.retryable,
        raw: scrubStellarSecrets(rawForLog(error)),
      }),
    );
    return mapped;
  }
}
