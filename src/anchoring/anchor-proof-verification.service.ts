import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { TtlCacheService } from '../common/cache/ttl-cache.service';
import { ErrorCode } from '../common/exceptions/error-codes';
import {
  ANCHOR_CHAIN_READER,
  ANCHOR_DATA_KEY_PREFIX,
} from './anchor-chain.reader';
import type {
  AnchorChainReader,
  OnChainAnchorTransaction,
} from './anchor-chain.reader';
import { MerklePathStep, merkleRootFromPath } from './merkle-proof';

/** Result shape shared with trust proof bundle verification. */
export interface ProofVerificationResult {
  valid: boolean;
  reason?: string;
  anchoredAt: string | null;
  txHash: string | null;
  explorerUrl: string | null;
}

export interface InclusionProofInput {
  eventHash: string;
  path: MerklePathStep[];
  txHash: string;
  merkleRoot?: string;
  batchId?: string;
}

/** Verification answers are cached briefly; outages (503) never are. */
export const PROOF_RESULT_CACHE_TTL_MS = 30_000;
/** Confirmed transactions are immutable, so a short read cache is safe. */
const TRANSACTION_CACHE_TTL_MS = 60_000;

const EXPLORER_NETWORKS: Record<string, string> = {
  mainnet: 'public',
  testnet: 'testnet',
};

export function invalidProof(reason: string): ProofVerificationResult {
  return {
    valid: false,
    reason,
    anchoredAt: null,
    txHash: null,
    explorerUrl: null,
  };
}

/**
 * Verifies that an event hash is included in a batch anchored on Stellar.
 *
 * The root is recomputed from the event hash and its Merkle path, then
 * compared with the root the platform account wrote on chain (a hash memo,
 * or a `petad:v1:<batchId>` manage_data entry) in the given transaction,
 * as read from Horizon. Only hashes are involved: no event payload is
 * accepted, read or returned.
 */
@Injectable()
export class AnchorProofVerificationService {
  constructor(
    @Inject(ANCHOR_CHAIN_READER) private readonly chain: AnchorChainReader,
    private readonly config: ConfigService,
    private readonly cache: TtlCacheService,
  ) {}

  async verify(input: InclusionProofInput): Promise<ProofVerificationResult> {
    const key = `anchor-proof:${createHash('sha256')
      .update(
        JSON.stringify([
          input.eventHash.toLowerCase(),
          input.path.map((step) => [step.hash.toLowerCase(), step.position]),
          input.txHash.toLowerCase(),
          input.merkleRoot?.toLowerCase() ?? null,
          input.batchId ?? null,
        ]),
      )
      .digest('hex')}`;

    const cached = this.cache.get<ProofVerificationResult>(key);
    if (cached) return cached;

    const result = await this.evaluate(input);
    return this.cache.set(key, result, PROOF_RESULT_CACHE_TTL_MS);
  }

  private async evaluate(
    input: InclusionProofInput,
  ): Promise<ProofVerificationResult> {
    const platformAccount = this.config.get<string>('stellar.publicKey');
    if (!platformAccount) {
      throw new ServiceUnavailableException({
        code: ErrorCode.SERVICE_UNAVAILABLE,
        message: 'Anchoring is not configured on this server',
      });
    }

    const root = merkleRootFromPath(input.eventHash, input.path);
    if (input.merkleRoot && input.merkleRoot.toLowerCase() !== root) {
      return invalidProof('ROOT_MISMATCH');
    }

    const tx = await this.readTransaction(input.txHash.toLowerCase());
    if (!tx) return invalidProof('TX_NOT_FOUND');
    if (!tx.successful) return invalidProof('TX_FAILED');
    if (tx.sourceAccount !== platformAccount) {
      return invalidProof('UNTRUSTED_ANCHOR_ACCOUNT');
    }

    const batchKey = input.batchId
      ? `${ANCHOR_DATA_KEY_PREFIX}${input.batchId}`
      : undefined;
    const anchored = tx.roots.some(
      (entry) =>
        entry.root === root &&
        (entry.source === 'memo' || !batchKey || entry.key === batchKey),
    );
    if (!anchored) return invalidProof('ROOT_NOT_ANCHORED');

    return {
      valid: true,
      anchoredAt: tx.createdAt.toISOString(),
      txHash: tx.hash,
      explorerUrl: this.explorerUrl(tx.hash),
    };
  }

  /** Only found, successful transactions are cached: they cannot change. */
  private async readTransaction(
    txHash: string,
  ): Promise<OnChainAnchorTransaction | null> {
    const key = `anchor-tx:${txHash}`;
    const cached = this.cache.get<OnChainAnchorTransaction>(key);
    if (cached) return cached;

    const tx = await this.chain.readTransaction(txHash);
    if (tx?.successful) this.cache.set(key, tx, TRANSACTION_CACHE_TTL_MS);
    return tx;
  }

  private explorerUrl(txHash: string): string | null {
    const network = this.config.get<string>('stellar.network') ?? 'testnet';
    const explorerNetwork = EXPLORER_NETWORKS[network];
    return explorerNetwork
      ? `https://stellar.expert/explorer/${explorerNetwork}/tx/${txHash}`
      : null;
  }
}
