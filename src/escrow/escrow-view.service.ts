import { Injectable } from '@nestjs/common';
import { StrKey } from '@stellar/stellar-sdk';
import { EventEntityType, Prisma } from '@prisma/client';
import { Role } from '../auth/enums/role.enum';
import { TtlCache } from '../common/cache/ttl-cache';
import { NotFoundAppException } from '../common/exceptions/app.exception';
import { PrismaService } from '../prisma/prisma.service';
import {
  StellarException,
  scrubStellarSecrets,
} from '../stellar/stellar-error.mapper';
import {
  StellarGateway,
  StellarNetwork,
  balanceOf,
} from '../stellar/stellar.gateway';
import {
  EscrowOnChainDto,
  EscrowResponseDto,
  EscrowStatusResponseDto,
  EscrowTransactionDto,
} from './dto/escrow-response.dto';

export interface EscrowViewer {
  userId: string;
  role: string;
}

/** How long an on-chain lookup is reused: at most one per escrow per window. */
export const ESCROW_ONCHAIN_CACHE_TTL_MS = 10_000;

/**
 * The columns an escrow view reads. Deliberately a select, not the whole
 * row: stellarSecretEncrypted and requiredSignatures are never loaded, so
 * no later change to the mapping can expose them.
 */
const ESCROW_VIEW_SELECT = {
  id: true,
  status: true,
  amount: true,
  assetCode: true,
  assetIssuer: true,
  stellarPublicKey: true,
  fundingTxHash: true,
  releaseTxHash: true,
  refundTxHash: true,
  createdAt: true,
  updatedAt: true,
  adoption: { select: { id: true, adopterId: true, ownerId: true } },
  custody: {
    select: {
      id: true,
      holderId: true,
      pet: { select: { currentOwnerId: true } },
    },
  },
} satisfies Prisma.EscrowSelect;

type EscrowViewRow = Prisma.EscrowGetPayload<{
  select: typeof ESCROW_VIEW_SELECT;
}>;

const EXPLORER: Partial<Record<StellarNetwork, string>> = {
  testnet: 'https://stellar.expert/explorer/testnet',
  mainnet: 'https://stellar.expert/explorer/public',
};

const TX_HASH = /^[0-9a-f]{64}$/i;

@Injectable()
export class EscrowViewService {
  private readonly onChainCache = new TtlCache();

  constructor(
    private readonly prisma: PrismaService,
    private readonly stellar: StellarGateway,
  ) {}

  async getEscrow(
    id: string,
    viewer: EscrowViewer,
  ): Promise<EscrowResponseDto> {
    const escrow = await this.loadVisible(id, viewer);
    const events = await this.prisma.eventLog.findMany({
      where: { entityType: EventEntityType.ESCROW, entityId: id },
      orderBy: { createdAt: 'asc' },
      select: { eventType: true, txHash: true, createdAt: true, payload: true },
    });

    const agreement = escrow.adoption
      ? { type: 'ADOPTION' as const, id: escrow.adoption.id }
      : escrow.custody
        ? { type: 'CUSTODY' as const, id: escrow.custody.id }
        : null;

    return {
      id: escrow.id,
      status: escrow.status,
      amount: escrow.amount.toFixed(2),
      asset: { code: escrow.assetCode, issuer: escrow.assetIssuer ?? null },
      account: {
        publicKey: escrow.stellarPublicKey,
        explorerUrl: this.accountLink(escrow.stellarPublicKey),
      },
      transactions: {
        funding: this.txLink(escrow.fundingTxHash),
        release: this.txLink(escrow.releaseTxHash),
        refund: this.txLink(escrow.refundTxHash),
      },
      agreement,
      network: this.stellar.network,
      createdAt: escrow.createdAt.toISOString(),
      updatedAt: escrow.updatedAt.toISOString(),
      events: events.map((event) => ({
        type: event.eventType,
        txHash: event.txHash ?? null,
        explorerUrl: this.txLink(event.txHash)?.explorerUrl ?? null,
        createdAt: event.createdAt.toISOString(),
        payload: scrubStellarSecrets(
          event.payload !== null && typeof event.payload === 'object'
            ? event.payload
            : {},
        ) as Record<string, unknown>,
      })),
    };
  }

  async getStatus(
    id: string,
    viewer: EscrowViewer,
    refresh = false,
  ): Promise<EscrowStatusResponseDto> {
    const escrow = await this.loadVisible(id, viewer);
    return {
      id: escrow.id,
      status: escrow.status,
      updatedAt: escrow.updatedAt.toISOString(),
      onChain: refresh ? await this.onChain(escrow) : null,
    };
  }

  /**
   * The escrow, if `viewer` may see it: an admin, or a party to the
   * agreement it secures. Anyone else gets the same 404 as for an escrow
   * that does not exist, so the endpoint cannot be used to probe for ids.
   */
  private async loadVisible(
    id: string,
    viewer: EscrowViewer,
  ): Promise<EscrowViewRow> {
    const escrow = await this.prisma.escrow.findUnique({
      where: { id },
      select: ESCROW_VIEW_SELECT,
    });
    if (!escrow || !this.canView(escrow, viewer)) {
      throw new NotFoundAppException('Escrow not found');
    }
    return escrow;
  }

  private canView(escrow: EscrowViewRow, viewer: EscrowViewer): boolean {
    if (viewer.role === String(Role.ADMIN)) {
      return true;
    }
    const parties = [
      escrow.adoption?.adopterId,
      escrow.adoption?.ownerId,
      escrow.custody?.holderId,
      escrow.custody?.pet?.currentOwnerId,
    ];
    return parties.some((party) => !!party && party === viewer.userId);
  }

  /**
   * What Horizon reports for the escrow account, reused for
   * ESCROW_ONCHAIN_CACHE_TTL_MS, so however often clients poll, Horizon is
   * asked at most once per escrow per window (and concurrent requests share
   * one lookup). A failed lookup is reported, not thrown: the stored status
   * is still the answer.
   */
  private onChain(escrow: EscrowViewRow): Promise<EscrowOnChainDto> {
    return this.onChainCache.wrap(
      `escrow:onchain:${escrow.id}`,
      ESCROW_ONCHAIN_CACHE_TTL_MS,
      async () => {
        const checkedAt = new Date().toISOString();
        if (!StrKey.isValidEd25519PublicKey(escrow.stellarPublicKey)) {
          return {
            checkedAt,
            accountExists: false,
            balance: null,
            error: null,
          };
        }
        try {
          const account = await this.stellar.getAccount(
            escrow.stellarPublicKey,
          );
          const asset =
            escrow.assetIssuer === null
              ? undefined
              : { code: escrow.assetCode, issuer: escrow.assetIssuer };
          return {
            checkedAt,
            accountExists: account !== null,
            balance: account ? balanceOf(account, asset) : null,
            error: null,
          };
        } catch (error) {
          return {
            checkedAt,
            accountExists: null,
            balance: null,
            error:
              error instanceof StellarException ? error.code : 'STELLAR_ERROR',
          };
        }
      },
    );
  }

  private accountLink(publicKey: string): string | null {
    const base = EXPLORER[this.stellar.network];
    return base && StrKey.isValidEd25519PublicKey(publicKey)
      ? `${base}/account/${publicKey}`
      : null;
  }

  private txLink(hash: string | null): EscrowTransactionDto | null {
    if (!hash) {
      return null;
    }
    const base = EXPLORER[this.stellar.network];
    return {
      hash,
      explorerUrl: base && TX_HASH.test(hash) ? `${base}/tx/${hash}` : null,
    };
  }
}
