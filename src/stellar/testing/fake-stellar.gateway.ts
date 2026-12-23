import { createHash } from 'crypto';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { mapStellarError } from '../stellar-error.mapper';
import {
  CreateAccountInput,
  SendPaymentInput,
  StellarAccount,
  StellarAsset,
  StellarGateway,
  StellarKeypair,
  StellarNetwork,
  StellarSubmitResult,
  StellarTransactionRecord,
  isNativeAsset,
} from '../stellar.gateway';

/** Stellar amounts have seven decimal places; the fake counts in stroops. */
const STROOPS = 10_000_000n;
const BASE_FEE = 100n;
const BASE_RESERVE = 5_000_000n; // 0.5 XLM

type GatewayMethod =
  | 'createAccount'
  | 'sendPayment'
  | 'getAccount'
  | 'getTransaction';

/**
 * A failure to inject: a Horizon result code (`tx_bad_seq`,
 * `op_underfunded`, ...), or `timeout` (Horizon 504), `rate_limited` (429)
 * or `unavailable` (503).
 */
export type ScriptedFailure = string;

interface FakeAccount {
  sequence: bigint;
  /** Keyed by assetKey(); values in stroops. */
  balances: Map<string, bigint>;
}

function assetKey(asset?: StellarAsset): string {
  return isNativeAsset(asset) ? 'native' : `${asset!.code}:${asset!.issuer}`;
}

function toStroops(amount: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(amount.trim());
  if (!match) {
    throw mapStellarError(horizonProblem('tx_failed', ['op_malformed']));
  }
  return BigInt(match[1]) * STROOPS + BigInt((match[2] ?? '').padEnd(7, '0'));
}

function fromStroops(stroops: bigint): string {
  const whole = stroops / STROOPS;
  const fraction = (stroops % STROOPS).toString().padStart(7, '0');
  return `${whole}.${fraction}`;
}

/** The error Horizon returns for a failed submission, as the SDK throws it. */
function horizonProblem(transaction: string, operations?: string[]): Error {
  return Object.assign(
    new Error('Transaction submission failed. Server responded: 400'),
    {
      name: 'BadResponseError',
      response: {
        type: 'https://stellar.org/horizon-errors/transaction_failed',
        title: 'Transaction Failed',
        status: 400,
        extras: { result_codes: { transaction, operations } },
      },
    },
  );
}

function scriptedError(failure: ScriptedFailure): Error {
  const http = (status: number, type: string) =>
    Object.assign(new Error(`Request failed with status ${status}`), {
      response: {
        status,
        data: { type: `https://stellar.org/horizon-errors/${type}`, status },
      },
    });
  switch (failure) {
    case 'timeout':
      return http(504, 'timeout');
    case 'rate_limited':
      return http(429, 'rate_limit_exceeded');
    case 'unavailable':
      return http(503, 'service_unavailable');
    default:
      return failure.startsWith('op_')
        ? horizonProblem('tx_failed', [failure])
        : horizonProblem(failure);
  }
}

/**
 * An in-memory Stellar ledger for unit and e2e tests: no network, and the
 * same answers every run.
 *
 * - Deterministic: keypairs come from a seed and a counter, transaction
 *   hashes from the transaction's content and position, ledgers count up
 *   from 1. Two fakes built with the same seed and driven the same way
 *   produce the same keys and hashes.
 * - Faithful where it matters: balances, the base reserve, fees, sequence
 *   numbers, trustlines and missing accounts behave as on Stellar, and
 *   fail with the same Horizon result codes, mapped by the same
 *   mapStellarError, as HorizonStellarGateway. The shared contract test
 *   (stellar-gateway.contract.ts) holds both to it.
 * - Scriptable: failNext() makes the next call(s) of a method fail with a
 *   given result code, timeout, rate limit or outage.
 *
 * One simplification: a transaction whose operation fails pays its fee and
 * uses its sequence number, as on Stellar, but is not recorded in a ledger
 * or returned by getTransaction.
 */
export class FakeStellarGateway extends StellarGateway {
  readonly network: StellarNetwork;
  private readonly accounts = new Map<string, FakeAccount>();
  private readonly transactions = new Map<string, StellarTransactionRecord>();
  private readonly scripted = new Map<GatewayMethod, ScriptedFailure[]>();
  private keyCounter = 0;
  private ledger = 0;
  private clock: number;

  constructor(
    private readonly seed = 'petad-fake-stellar',
    options: { network?: StellarNetwork; now?: Date } = {},
  ) {
    super();
    this.network = options.network ?? 'testnet';
    this.clock = (options.now ?? new Date('2026-01-01T00:00:00Z')).getTime();
  }

  // ─── Test controls ────────────────────────────────────────────────────

  /** Makes the next `times` calls of `method` fail with `failure`. */
  failNext(method: GatewayMethod, failure: ScriptedFailure, times = 1): this {
    const queue = this.scripted.get(method) ?? [];
    for (let i = 0; i < times; i++) {
      queue.push(failure);
    }
    this.scripted.set(method, queue);
    return this;
  }

  /** Friendbot: creates (or tops up) an account with XLM. */
  fund(publicKey: string, amount = '10000'): void {
    const account = this.accounts.get(publicKey) ?? this.newAccount();
    account.balances.set(
      'native',
      (account.balances.get('native') ?? 0n) + toStroops(amount),
    );
    this.accounts.set(publicKey, account);
  }

  /** Opens a trustline (and its reserve) for `asset` on the account. */
  addTrustline(publicKey: string, asset: StellarAsset): void {
    const account = this.require(publicKey, 'tx_no_source_account');
    if (!account.balances.has(assetKey(asset))) {
      account.balances.set(assetKey(asset), 0n);
    }
  }

  /** Every transaction applied so far, oldest first. */
  appliedTransactions(): StellarTransactionRecord[] {
    return [...this.transactions.values()];
  }

  // ─── StellarGateway ───────────────────────────────────────────────────

  generateKeypair(): StellarKeypair {
    const raw = createHash('sha256')
      .update(`${this.seed}:key:${this.keyCounter++}`)
      .digest();
    const pair = Keypair.fromRawEd25519Seed(raw);
    return { publicKey: pair.publicKey(), secret: pair.secret() };
  }

  createAccount(input: CreateAccountInput): Promise<StellarSubmitResult> {
    return this.call('createAccount', () => {
      const { source, publicKey } = this.signer(input.sourceSecret);
      this.requireValidKey(input.destination);
      const amount = toStroops(input.startingBalance);
      this.chargeFee(source);
      if (this.accounts.has(input.destination)) {
        throw horizonProblem('tx_failed', ['op_already_exists']);
      }
      if (amount < 2n * BASE_RESERVE) {
        throw horizonProblem('tx_failed', ['op_low_reserve']);
      }
      this.debit(source, 'native', amount);
      const created = this.newAccount();
      created.balances.set('native', amount);
      this.accounts.set(input.destination, created);
      return this.record('createAccount', publicKey, input);
    });
  }

  sendPayment(input: SendPaymentInput): Promise<StellarSubmitResult> {
    return this.call('sendPayment', () => {
      const { source, publicKey } = this.signer(input.sourceSecret);
      this.requireValidKey(input.destination);
      const amount = toStroops(input.amount);
      const key = assetKey(input.asset);
      this.chargeFee(source);
      const destination = this.accounts.get(input.destination);
      if (!destination) {
        throw horizonProblem('tx_failed', ['op_no_destination']);
      }
      const issuing =
        !isNativeAsset(input.asset) && input.asset?.issuer === publicKey;
      if (!isNativeAsset(input.asset) && !destination.balances.has(key)) {
        throw horizonProblem('tx_failed', ['op_no_trust']);
      }
      if (!issuing) {
        if (!isNativeAsset(input.asset) && !source.balances.has(key)) {
          throw horizonProblem('tx_failed', ['op_src_no_trust']);
        }
        this.debit(source, key, amount);
      }
      destination.balances.set(
        key,
        (destination.balances.get(key) ?? 0n) + amount,
      );
      return this.record('sendPayment', publicKey, input);
    });
  }

  getAccount(publicKey: string): Promise<StellarAccount | null> {
    return this.call('getAccount', () => {
      const account = this.accounts.get(publicKey);
      if (!account) {
        return null;
      }
      return {
        publicKey,
        sequence: account.sequence.toString(),
        balances: [...account.balances.entries()].map(([key, stroops]) => {
          if (key === 'native') {
            return {
              assetCode: 'XLM',
              assetIssuer: null,
              balance: fromStroops(stroops),
            };
          }
          const [code, issuer] = key.split(':');
          return {
            assetCode: code,
            assetIssuer: issuer,
            balance: fromStroops(stroops),
          };
        }),
      };
    });
  }

  getTransaction(hash: string): Promise<StellarTransactionRecord | null> {
    return this.call(
      'getTransaction',
      () => this.transactions.get(hash) ?? null,
    );
  }

  // ─── Ledger rules ─────────────────────────────────────────────────────

  private async call<T>(method: GatewayMethod, run: () => T): Promise<T> {
    await Promise.resolve();
    const failure = this.scripted.get(method)?.shift();
    try {
      if (failure) {
        throw scriptedError(failure);
      }
      return run();
    } catch (error) {
      throw mapStellarError(error);
    }
  }

  private newAccount(): FakeAccount {
    // Like Stellar, a new account's sequence starts at its ledger << 32.
    return {
      sequence: BigInt(this.ledger + 1) << 32n,
      balances: new Map([['native', 0n]]),
    };
  }

  private signer(secret: string): { source: FakeAccount; publicKey: string } {
    let publicKey: string;
    try {
      publicKey = Keypair.fromSecret(secret).publicKey();
    } catch {
      throw horizonProblem('tx_bad_auth');
    }
    return {
      source: this.require(publicKey, 'tx_no_source_account'),
      publicKey,
    };
  }

  private require(publicKey: string, missing: string): FakeAccount {
    const account = this.accounts.get(publicKey);
    if (!account) {
      throw horizonProblem(missing);
    }
    return account;
  }

  private requireValidKey(publicKey: string): void {
    if (!StrKey.isValidEd25519PublicKey(publicKey)) {
      throw horizonProblem('tx_failed', ['op_malformed']);
    }
  }

  /** The XLM an account must keep: two base reserves plus one per trustline. */
  private minimumBalance(account: FakeAccount): bigint {
    const trustlines = BigInt(account.balances.size - 1);
    return (2n + trustlines) * BASE_RESERVE;
  }

  /**
   * Charged before the operation runs: as on Stellar, a transaction whose
   * operation then fails still pays its fee and uses its sequence number.
   */
  private chargeFee(source: FakeAccount): void {
    const native = source.balances.get('native') ?? 0n;
    if (native - BASE_FEE < this.minimumBalance(source)) {
      throw horizonProblem('tx_insufficient_balance');
    }
    source.balances.set('native', native - BASE_FEE);
    source.sequence += 1n;
  }

  private debit(source: FakeAccount, key: string, amount: bigint): void {
    const held = source.balances.get(key) ?? 0n;
    const floor = key === 'native' ? this.minimumBalance(source) : 0n;
    if (held - amount < floor) {
      throw horizonProblem('tx_failed', ['op_underfunded']);
    }
    source.balances.set(key, held - amount);
  }

  private record(
    kind: string,
    source: string,
    input: object,
  ): StellarSubmitResult {
    this.ledger += 1;
    this.clock += 5_000; // about one ledger close
    const hash = createHash('sha256')
      .update(
        JSON.stringify({
          seed: this.seed,
          ledger: this.ledger,
          kind,
          source,
          input: { ...input, sourceSecret: undefined },
        }),
      )
      .digest('hex');
    this.transactions.set(hash, {
      hash,
      successful: true,
      ledger: this.ledger,
      createdAt: new Date(this.clock).toISOString(),
    });
    return { hash, ledger: this.ledger };
  }
}
