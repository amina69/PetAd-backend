import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ErrorCode } from '../common/exceptions/error-codes';

export const ANCHOR_CHAIN_READER = Symbol('ANCHOR_CHAIN_READER');

/** manage_data entries carrying a batch root use this versioned key prefix. */
export const ANCHOR_DATA_KEY_PREFIX = 'petad:v1:';

export interface AnchoredRoot {
  /** Where the root was found in the transaction. */
  source: 'memo' | 'manage_data';
  /** manage_data entry name, e.g. `petad:v1:<batchId>`. */
  key?: string;
  /** 32-byte hex root. */
  root: string;
}

export interface OnChainAnchorTransaction {
  hash: string;
  ledger: number;
  createdAt: Date;
  sourceAccount: string;
  successful: boolean;
  roots: AnchoredRoot[];
}

export interface AnchorChainReader {
  /** The transaction, or null when the network has no such transaction. */
  readTransaction(txHash: string): Promise<OnChainAnchorTransaction | null>;
}

const DEFAULT_HORIZON_URLS: Record<string, string> = {
  mainnet: 'https://horizon.stellar.org',
  testnet: 'https://horizon-testnet.stellar.org',
  futurenet: 'https://horizon-futurenet.stellar.org',
};

const HORIZON_TIMEOUT_MS = 5_000;

interface HorizonTransaction {
  hash: string;
  ledger: number;
  created_at: string;
  source_account: string;
  successful: boolean;
  memo_type?: string;
  memo?: string;
}

interface HorizonOperations {
  _embedded?: {
    records?: Array<{ type?: string; name?: string; value?: string | null }>;
  };
}

/** A root may be stored as 32 raw bytes or as 64 ASCII hex characters. */
export function decodeRoot(base64: string | null | undefined): string | null {
  if (!base64) return null;
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length === 32) return bytes.toString('hex');
  const text = bytes.toString('ascii');
  return /^[0-9a-f]{64}$/i.test(text) ? text.toLowerCase() : null;
}

/** Reads anchor transactions from Horizon's public REST API. */
@Injectable()
export class HorizonAnchorChainReader implements AnchorChainReader {
  private readonly logger = new Logger(HorizonAnchorChainReader.name);

  constructor(private readonly config: ConfigService) {}

  private get horizonUrl(): string {
    const configured = this.config.get<string>('stellar.horizonUrl');
    const network = this.config.get<string>('stellar.network') ?? 'testnet';
    return (configured || DEFAULT_HORIZON_URLS[network] || '').replace(
      /\/+$/,
      '',
    );
  }

  async readTransaction(
    txHash: string,
  ): Promise<OnChainAnchorTransaction | null> {
    const tx = await this.get<HorizonTransaction>(`/transactions/${txHash}`);
    if (!tx) return null;

    const roots: AnchoredRoot[] = [];
    if (tx.memo_type === 'hash') {
      const root = decodeRoot(tx.memo);
      if (root) roots.push({ source: 'memo', root });
    }

    const operations = await this.get<HorizonOperations>(
      `/transactions/${txHash}/operations?limit=200`,
    );
    for (const op of operations?._embedded?.records ?? []) {
      if (op.type !== 'manage_data') continue;
      if (!op.name?.startsWith(ANCHOR_DATA_KEY_PREFIX)) continue;
      const root = decodeRoot(op.value);
      if (root) roots.push({ source: 'manage_data', key: op.name, root });
    }

    return {
      hash: tx.hash,
      ledger: tx.ledger,
      createdAt: new Date(tx.created_at),
      sourceAccount: tx.source_account,
      successful: tx.successful,
      roots,
    };
  }

  private async get<T>(path: string): Promise<T | null> {
    let response: Response;
    try {
      response = await fetch(`${this.horizonUrl}${path}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(HORIZON_TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.warn(
        `Horizon request failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw this.unavailable();
    }
    if (response.status === 404) return null;
    if (!response.ok) {
      this.logger.warn(`Horizon answered ${response.status} for ${path}`);
      throw this.unavailable();
    }
    return (await response.json()) as T;
  }

  private unavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException({
      code: ErrorCode.SERVICE_UNAVAILABLE,
      message: 'The Stellar network could not be reached; try again shortly',
    });
  }
}
