import { StellarException } from '../stellar-error.mapper';
import { StellarGateway, StellarKeypair, balanceOf } from '../stellar.gateway';

export interface GatewayContractSetup {
  gateway: StellarGateway;
  /** Creates `publicKey` on the network with plenty of XLM (friendbot). */
  fund: (publicKey: string) => Promise<void>;
}

async function expectStellarError(
  run: Promise<unknown>,
  code: string,
  retryable: boolean,
): Promise<void> {
  let caught: unknown;
  try {
    await run;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(StellarException);
  expect(caught).toMatchObject({ code, retryable });
}

/**
 * The behaviour every StellarGateway must have. It runs against
 * FakeStellarGateway in the default test run (src/stellar/testing) and
 * against Horizon on testnet in `npm run test:stellar` (test/stellar), so
 * the fake cannot quietly drift from what the network does.
 */
export function describeStellarGatewayContract(
  name: string,
  setup: () => Promise<GatewayContractSetup>,
  timeoutMs = 5_000,
): void {
  describe(`StellarGateway contract: ${name}`, () => {
    let gateway: StellarGateway;
    let fund: GatewayContractSetup['fund'];
    let payer: StellarKeypair;
    let escrow: StellarKeypair;
    let createdHash: string;

    beforeAll(async () => {
      ({ gateway, fund } = await setup());
      payer = gateway.generateKeypair();
      escrow = gateway.generateKeypair();
      await fund(payer.publicKey);
    }, timeoutMs * 4);

    it('generates valid, distinct keypairs', () => {
      const a = gateway.generateKeypair();
      const b = gateway.generateKeypair();
      expect(a.publicKey).toMatch(/^G[A-Z2-7]{55}$/);
      expect(a.secret).toMatch(/^S[A-Z2-7]{55}$/);
      expect(a.publicKey).not.toBe(b.publicKey);
    });

    it(
      'reports an account that does not exist as null',
      async () => {
        await expect(
          gateway.getAccount(gateway.generateKeypair().publicKey),
        ).resolves.toBeNull();
      },
      timeoutMs,
    );

    it(
      'reads a funded account and its XLM balance',
      async () => {
        const account = await gateway.getAccount(payer.publicKey);
        expect(account?.publicKey).toBe(payer.publicKey);
        expect(Number(balanceOf(account!))).toBeGreaterThan(100);
      },
      timeoutMs,
    );

    it(
      'creates an escrow account with its starting balance',
      async () => {
        const result = await gateway.createAccount({
          sourceSecret: payer.secret,
          destination: escrow.publicKey,
          startingBalance: '2',
        });
        createdHash = result.hash;

        expect(result.hash).toMatch(/^[0-9a-f]{64}$/);
        expect(result.ledger).toBeGreaterThan(0);
        const account = await gateway.getAccount(escrow.publicKey);
        expect(balanceOf(account!)).toBe('2.0000000');
      },
      timeoutMs,
    );

    it(
      'finds the transaction it submitted',
      async () => {
        const tx = await gateway.getTransaction(createdHash);
        expect(tx).toMatchObject({ hash: createdHash, successful: true });
        expect(tx!.ledger).toBeGreaterThan(0);
        expect(Number.isNaN(Date.parse(tx!.createdAt))).toBe(false);
      },
      timeoutMs,
    );

    it(
      'reports an unknown transaction as null',
      async () => {
        await expect(
          gateway.getTransaction('0'.repeat(64)),
        ).resolves.toBeNull();
      },
      timeoutMs,
    );

    it(
      'pays XLM into the escrow',
      async () => {
        const result = await gateway.sendPayment({
          sourceSecret: payer.secret,
          destination: escrow.publicKey,
          amount: '1.5',
          memo: 'petad-contract',
        });

        expect(result.hash).toMatch(/^[0-9a-f]{64}$/);
        const account = await gateway.getAccount(escrow.publicKey);
        expect(balanceOf(account!)).toBe('3.5000000');
      },
      timeoutMs,
    );

    it(
      'refuses a payment larger than the balance: STELLAR_UNDERFUNDED, terminal',
      async () => {
        await expectStellarError(
          gateway.sendPayment({
            sourceSecret: escrow.secret,
            destination: payer.publicKey,
            amount: '500',
          }),
          'STELLAR_UNDERFUNDED',
          false,
        );
      },
      timeoutMs,
    );

    it(
      'refuses a payment to an account that does not exist: STELLAR_ACCOUNT_NOT_FOUND, terminal',
      async () => {
        await expectStellarError(
          gateway.sendPayment({
            sourceSecret: payer.secret,
            destination: gateway.generateKeypair().publicKey,
            amount: '1',
          }),
          'STELLAR_ACCOUNT_NOT_FOUND',
          false,
        );
      },
      timeoutMs,
    );

    it(
      'refuses an asset the receiver does not trust: STELLAR_NO_TRUSTLINE, terminal',
      async () => {
        await expectStellarError(
          gateway.sendPayment({
            sourceSecret: payer.secret,
            destination: escrow.publicKey,
            amount: '1',
            asset: { code: 'PETAD', issuer: payer.publicKey },
          }),
          'STELLAR_NO_TRUSTLINE',
          false,
        );
      },
      timeoutMs,
    );

    it(
      'refuses to spend from an account that does not exist: STELLAR_ACCOUNT_NOT_FOUND',
      async () => {
        const ghost = gateway.generateKeypair();
        await expectStellarError(
          gateway.sendPayment({
            sourceSecret: ghost.secret,
            destination: payer.publicKey,
            amount: '1',
          }),
          'STELLAR_ACCOUNT_NOT_FOUND',
          false,
        );
      },
      timeoutMs,
    );
  });
}
