import { Prisma } from '@prisma/client';
import { NotFoundAppException } from '../common/exceptions/app.exception';
import { FakeStellarGateway } from '../stellar/testing/fake-stellar.gateway';
import { EscrowViewService } from './escrow-view.service';

const ADOPTER = 'user-adopter';
const OWNER = 'user-owner';
const HOLDER = 'user-holder';
const STRANGER = 'user-stranger';
const SECRET_CIPHERTEXT = 'ENCRYPTED_SECRET_do_not_leak';
const TX = 'a'.repeat(64);

function escrowRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'escrow-1',
    status: 'FUNDED',
    amount: new Prisma.Decimal('100'),
    assetCode: 'XLM',
    assetIssuer: null,
    stellarPublicKey: 'ESCROW_placeholder',
    fundingTxHash: TX,
    releaseTxHash: null,
    refundTxHash: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-02T00:00:00Z'),
    adoption: { id: 'adoption-1', adopterId: ADOPTER, ownerId: OWNER },
    custody: null,
    // A real row has these; the service must never pass them on.
    stellarSecretEncrypted: SECRET_CIPHERTEXT,
    requiredSignatures: 2,
    ...overrides,
  };
}

function setup(row: unknown = escrowRow(), gateway = new FakeStellarGateway()) {
  const prisma = {
    escrow: { findUnique: jest.fn().mockResolvedValue(row) },
    eventLog: {
      findMany: jest.fn().mockResolvedValue([
        {
          eventType: 'ESCROW_FUNDED',
          txHash: TX,
          createdAt: new Date('2026-01-01T01:00:00Z'),
          payload: {
            fromStatus: 'CREATED',
            toStatus: 'FUNDED',
            secret: 'SHOULD_NOT_APPEAR',
          },
        },
      ]),
    },
  };
  const service = new EscrowViewService(prisma as never, gateway);
  return { service, prisma, gateway };
}

const party = { userId: ADOPTER, role: 'USER' };

describe('EscrowViewService.getEscrow', () => {
  it('returns exactly the documented keys, and never the secret', async () => {
    const { service } = setup();

    const view = await service.getEscrow('escrow-1', party);

    expect(Object.keys(view).sort()).toEqual(
      [
        'account',
        'agreement',
        'amount',
        'asset',
        'createdAt',
        'events',
        'id',
        'network',
        'status',
        'transactions',
        'updatedAt',
      ].sort(),
    );
    const json = JSON.stringify(view);
    expect(json).not.toContain('stellarSecretEncrypted');
    expect(json).not.toContain(SECRET_CIPHERTEXT);
    expect(json).not.toContain('requiredSignatures');
    expect(json).not.toContain('SHOULD_NOT_APPEAR');
    expect(view).toMatchObject({
      id: 'escrow-1',
      status: 'FUNDED',
      amount: '100.00',
      asset: { code: 'XLM', issuer: null },
      agreement: { type: 'ADOPTION', id: 'adoption-1' },
      network: 'testnet',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
  });

  it('never even loads the secret columns', async () => {
    const { service, prisma } = setup();

    await service.getEscrow('escrow-1', party);

    const [args] = prisma.escrow.findUnique.mock.calls[0] as [
      { select: Record<string, unknown> },
    ];
    expect(args.select).not.toHaveProperty('stellarSecretEncrypted');
    expect(args.select).not.toHaveProperty('requiredSignatures');
  });

  it('links transactions to the explorer, and leaves non-Stellar hashes unlinked', async () => {
    const { service } = setup(escrowRow({ releaseTxHash: 'fake_stellar_123' }));

    const view = await service.getEscrow('escrow-1', party);

    expect(view.transactions.funding).toEqual({
      hash: TX,
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${TX}`,
    });
    expect(view.transactions.release).toEqual({
      hash: 'fake_stellar_123',
      explorerUrl: null,
    });
    expect(view.transactions.refund).toBeNull();
    // A placeholder address is not a Stellar account: no link.
    expect(view.account).toEqual({
      publicKey: 'ESCROW_placeholder',
      explorerUrl: null,
    });
  });

  it('returns the event history, oldest first, with secrets scrubbed', async () => {
    const { service, prisma } = setup();

    const view = await service.getEscrow('escrow-1', party);

    expect(prisma.eventLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { createdAt: 'asc' } }),
    );
    expect(view.events).toEqual([
      {
        type: 'ESCROW_FUNDED',
        txHash: TX,
        explorerUrl: `https://stellar.expert/explorer/testnet/tx/${TX}`,
        createdAt: '2026-01-01T01:00:00.000Z',
        payload: {
          fromStatus: 'CREATED',
          toStatus: 'FUNDED',
          secret: '[REDACTED]',
        },
      },
    ]);
  });

  describe('who may see it', () => {
    const custodyRow = escrowRow({
      adoption: null,
      custody: {
        id: 'custody-1',
        holderId: HOLDER,
        pet: { currentOwnerId: OWNER },
      },
    });

    it.each([
      ['the adopter', escrowRow(), { userId: ADOPTER, role: 'USER' }],
      ['the owner', escrowRow(), { userId: OWNER, role: 'SHELTER' }],
      ['an admin', escrowRow(), { userId: STRANGER, role: 'ADMIN' }],
      ['the custodian', custodyRow, { userId: HOLDER, role: 'USER' }],
      ["the pet's owner", custodyRow, { userId: OWNER, role: 'USER' }],
    ])('%s', async (_who, row, viewer) => {
      const { service } = setup(row);
      await expect(
        service.getEscrow('escrow-1', viewer),
      ).resolves.toMatchObject({
        id: 'escrow-1',
      });
    });

    it.each([
      [
        'a user who is not a party',
        escrowRow(),
        { userId: STRANGER, role: 'USER' },
      ],
      [
        'an auditor who is not a party',
        escrowRow(),
        { userId: STRANGER, role: 'AUDITOR' },
      ],
      [
        'anyone, for an escrow with no agreement',
        escrowRow({ adoption: null }),
        { userId: ADOPTER, role: 'USER' },
      ],
    ])('not %s: 404, as if it did not exist', async (_who, row, viewer) => {
      const { service, prisma } = setup(row);

      await expect(
        service.getEscrow('escrow-1', viewer),
      ).rejects.toBeInstanceOf(NotFoundAppException);
      await expect(service.getStatus('escrow-1', viewer)).rejects.toMatchObject(
        {
          code: 'NOT_FOUND',
        },
      );
      expect(prisma.eventLog.findMany).not.toHaveBeenCalled();
    });

    it('404 for an escrow that does not exist', async () => {
      const { service } = setup(null);
      await expect(service.getEscrow('missing', party)).rejects.toMatchObject({
        code: 'NOT_FOUND',
        message: 'Escrow not found',
      });
    });
  });
});

describe('EscrowViewService.getStatus', () => {
  it('returns the stored status without touching Horizon by default', async () => {
    const gateway = new FakeStellarGateway();
    const getAccount = jest.spyOn(gateway, 'getAccount');
    const { service } = setup(escrowRow({ status: 'DISPUTED' }), gateway);

    await expect(service.getStatus('escrow-1', party)).resolves.toEqual({
      id: 'escrow-1',
      status: 'DISPUTED',
      updatedAt: '2026-01-02T00:00:00.000Z',
      onChain: null,
    });
    expect(getAccount).not.toHaveBeenCalled();
  });

  it('with refresh, reports the escrow account from Horizon and caches it for 10 seconds', async () => {
    const gateway = new FakeStellarGateway();
    const escrowKey = gateway.generateKeypair().publicKey;
    gateway.fund(escrowKey, '100');
    const getAccount = jest.spyOn(gateway, 'getAccount');
    const { service } = setup(
      escrowRow({ stellarPublicKey: escrowKey }),
      gateway,
    );

    const first = await service.getStatus('escrow-1', party, true);
    const second = await service.getStatus('escrow-1', party, true);

    expect(first.onChain).toMatchObject({
      accountExists: true,
      balance: '100.0000000',
      error: null,
    });
    expect(second.onChain).toEqual(first.onChain);
    expect(getAccount).toHaveBeenCalledTimes(1);

    jest.useFakeTimers({ now: Date.now() + 10_001 });
    try {
      await service.getStatus('escrow-1', party, true);
      expect(getAccount).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('reports a Horizon failure instead of failing the request', async () => {
    const gateway = new FakeStellarGateway();
    const escrowKey = gateway.generateKeypair().publicKey;
    gateway.failNext('getAccount', 'timeout');
    const { service } = setup(
      escrowRow({ stellarPublicKey: escrowKey }),
      gateway,
    );

    const status = await service.getStatus('escrow-1', party, true);

    expect(status.status).toBe('FUNDED');
    expect(status.onChain).toMatchObject({
      accountExists: null,
      balance: null,
      error: 'STELLAR_TIMEOUT',
    });
  });

  it('does not ask Horizon about a placeholder address', async () => {
    const gateway = new FakeStellarGateway();
    const getAccount = jest.spyOn(gateway, 'getAccount');
    const { service } = setup(escrowRow(), gateway);

    const status = await service.getStatus('escrow-1', party, true);

    expect(status.onChain).toMatchObject({ accountExists: false, error: null });
    expect(getAccount).not.toHaveBeenCalled();
  });
});
