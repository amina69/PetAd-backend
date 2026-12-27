/**
 * The Stellar operations the platform relies on, behind one seam.
 *
 * HorizonStellarGateway talks to a Horizon server; FakeStellarGateway
 * (src/stellar/testing) keeps an in-memory ledger for unit and e2e tests.
 * Both are checked against the same contract
 * (src/stellar/testing/stellar-gateway.contract.ts): the fake in the
 * default test run, Horizon on testnet in the nightly `npm run test:stellar`.
 *
 * Every method fails with a StellarException (see stellar-error.mapper.ts),
 * never with a raw SDK or HTTP error, so callers and queues can rely on its
 * `code` and `retryable`.
 */
export type StellarNetwork = 'testnet' | 'mainnet' | 'futurenet';

/** A Stellar asset. XLM is `{ code: 'XLM' }`, with no issuer. */
export interface StellarAsset {
  code: string;
  issuer?: string;
}

export interface StellarBalance {
  assetCode: string;
  /** Null for XLM. */
  assetIssuer: string | null;
  /** In whole units, with Stellar's seven decimal places: "10.0000000". */
  balance: string;
}

export interface StellarAccount {
  publicKey: string;
  sequence: string;
  balances: StellarBalance[];
}

export interface StellarSubmitResult {
  hash: string;
  ledger: number;
}

export interface StellarTransactionRecord {
  hash: string;
  successful: boolean;
  ledger: number;
  createdAt: string;
}

export interface StellarKeypair {
  publicKey: string;
  secret: string;
}

export interface CreateAccountInput {
  /** The funding account's secret. It signs and pays. */
  sourceSecret: string;
  destination: string;
  /** XLM to give the new account, e.g. "2". */
  startingBalance: string;
}

export interface SendPaymentInput {
  sourceSecret: string;
  destination: string;
  /** In whole units, e.g. "12.5". */
  amount: string;
  /** Defaults to XLM. */
  asset?: StellarAsset;
  memo?: string;
}

export abstract class StellarGateway {
  abstract readonly network: StellarNetwork;

  /** A new keypair. Nothing is created on the network. */
  abstract generateKeypair(): StellarKeypair;

  /** Creates `destination` on the network, funded with XLM by the source. */
  abstract createAccount(
    input: CreateAccountInput,
  ): Promise<StellarSubmitResult>;

  abstract sendPayment(input: SendPaymentInput): Promise<StellarSubmitResult>;

  /** The account, or null if it does not exist on the network. */
  abstract getAccount(publicKey: string): Promise<StellarAccount | null>;

  /** The transaction, or null if the network does not know it. */
  abstract getTransaction(
    hash: string,
  ): Promise<StellarTransactionRecord | null>;
}

export function isNativeAsset(asset?: StellarAsset): boolean {
  return !asset || (asset.code === 'XLM' && !asset.issuer);
}

/** The balance of `asset` in `account`, or null if it holds none. */
export function balanceOf(
  account: StellarAccount,
  asset?: StellarAsset,
): string | null {
  const native = isNativeAsset(asset);
  const line = account.balances.find((b) =>
    native
      ? b.assetIssuer === null
      : b.assetCode === asset?.code && b.assetIssuer === asset?.issuer,
  );
  return line?.balance ?? null;
}
