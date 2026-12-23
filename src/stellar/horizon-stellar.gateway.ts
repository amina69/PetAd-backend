import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Memo,
  Networks,
  NotFoundError,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { StellarErrorMapper } from './stellar-error.mapper';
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
} from './stellar.gateway';

const PASSPHRASES: Record<StellarNetwork, string> = {
  testnet: Networks.TESTNET,
  mainnet: Networks.PUBLIC,
  futurenet: Networks.FUTURENET,
};

const DEFAULT_HORIZON: Record<StellarNetwork, string> = {
  testnet: 'https://horizon-testnet.stellar.org',
  mainnet: 'https://horizon.stellar.org',
  futurenet: 'https://horizon-futurenet.stellar.org',
};

export interface HorizonGatewayOptions {
  network: StellarNetwork;
  /** Defaults to the network's public Horizon. */
  horizonUrl?: string;
  /** How long a built transaction stays valid. Defaults to 60 seconds. */
  transactionTimeoutSeconds?: number;
}

function toAsset(asset?: StellarAsset): Asset {
  return isNativeAsset(asset)
    ? Asset.native()
    : new Asset(asset!.code, asset!.issuer);
}

/** A Stellar gateway backed by a Horizon server, via @stellar/stellar-sdk. */
export class HorizonStellarGateway extends StellarGateway {
  readonly network: StellarNetwork;
  private readonly server: Horizon.Server;
  private readonly passphrase: string;
  private readonly timeoutSeconds: number;

  constructor(
    options: HorizonGatewayOptions,
    private readonly errors: StellarErrorMapper = new StellarErrorMapper(),
  ) {
    super();
    this.network = options.network;
    this.passphrase = PASSPHRASES[options.network];
    this.timeoutSeconds = options.transactionTimeoutSeconds ?? 60;
    const url = options.horizonUrl ?? DEFAULT_HORIZON[options.network];
    this.server = new Horizon.Server(url, {
      allowHttp: url.startsWith('http://'),
    });
  }

  generateKeypair(): StellarKeypair {
    const pair = Keypair.random();
    return { publicKey: pair.publicKey(), secret: pair.secret() };
  }

  createAccount(input: CreateAccountInput): Promise<StellarSubmitResult> {
    return this.submit('createAccount', input.sourceSecret, (builder) =>
      builder.addOperation(
        Operation.createAccount({
          destination: input.destination,
          startingBalance: input.startingBalance,
        }),
      ),
    );
  }

  sendPayment(input: SendPaymentInput): Promise<StellarSubmitResult> {
    return this.submit('sendPayment', input.sourceSecret, (builder) => {
      builder.addOperation(
        Operation.payment({
          destination: input.destination,
          asset: toAsset(input.asset),
          amount: input.amount,
        }),
      );
      if (input.memo) {
        builder.addMemo(Memo.text(input.memo));
      }
      return builder;
    });
  }

  async getAccount(publicKey: string): Promise<StellarAccount | null> {
    try {
      const account = await this.server.loadAccount(publicKey);
      return {
        publicKey: account.accountId(),
        sequence: account.sequenceNumber(),
        balances: account.balances
          .filter((b) => 'balance' in b)
          .map((b) => ({
            assetCode:
              b.asset_type === 'native'
                ? 'XLM'
                : String((b as { asset_code?: string }).asset_code),
            assetIssuer:
              b.asset_type === 'native'
                ? null
                : String((b as { asset_issuer?: string }).asset_issuer),
            balance: b.balance,
          })),
      };
    } catch (error) {
      if (error instanceof NotFoundError) {
        return null;
      }
      throw this.errors.map(error, 'getAccount');
    }
  }

  async getTransaction(hash: string): Promise<StellarTransactionRecord | null> {
    try {
      const tx = await this.server.transactions().transaction(hash).call();
      return {
        hash: tx.hash,
        successful: tx.successful,
        ledger: tx.ledger_attr,
        createdAt: tx.created_at,
      };
    } catch (error) {
      if (error instanceof NotFoundError) {
        return null;
      }
      throw this.errors.map(error, 'getTransaction');
    }
  }

  private async submit(
    context: string,
    sourceSecret: string,
    build: (builder: TransactionBuilder) => TransactionBuilder,
  ): Promise<StellarSubmitResult> {
    try {
      const signer = Keypair.fromSecret(sourceSecret);
      const source = await this.server.loadAccount(signer.publicKey());
      const builder = new TransactionBuilder(source, {
        fee: BASE_FEE,
        networkPassphrase: this.passphrase,
      });
      const tx = build(builder).setTimeout(this.timeoutSeconds).build();
      tx.sign(signer);
      const result = await this.server.submitTransaction(tx);
      return { hash: result.hash, ledger: result.ledger };
    } catch (error) {
      throw this.errors.map(error, context);
    }
  }
}
