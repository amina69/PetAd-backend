import { StellarException } from '../stellar-error.mapper';
import { balanceOf } from '../stellar.gateway';
import { FakeStellarGateway } from './fake-stellar.gateway';
import { describeStellarGatewayContract } from './stellar-gateway.contract';

describeStellarGatewayContract('FakeStellarGateway', () => {
  const gateway = new FakeStellarGateway();
  return Promise.resolve({
    gateway,
    fund: (publicKey: string) => Promise.resolve(gateway.fund(publicKey)),
  });
});

async function scenario(gateway: FakeStellarGateway) {
  const payer = gateway.generateKeypair();
  const escrow = gateway.generateKeypair();
  gateway.fund(payer.publicKey);
  const created = await gateway.createAccount({
    sourceSecret: payer.secret,
    destination: escrow.publicKey,
    startingBalance: '5',
  });
  const paid = await gateway.sendPayment({
    sourceSecret: payer.secret,
    destination: escrow.publicKey,
    amount: '2',
  });
  return { payer, escrow, created, paid };
}

describe('FakeStellarGateway', () => {
  it('is deterministic: same seed, same keys and hashes', async () => {
    const first = await scenario(new FakeStellarGateway('seed-a'));
    const second = await scenario(new FakeStellarGateway('seed-a'));
    const other = await scenario(new FakeStellarGateway('seed-b'));

    expect(second).toEqual(first);
    expect(other.payer.publicKey).not.toBe(first.payer.publicKey);
    expect(other.created.hash).not.toBe(first.created.hash);
  });

  it('never puts a secret into a transaction hash input', async () => {
    const a = new FakeStellarGateway('same');
    const b = new FakeStellarGateway('same');
    // Same transaction from the same account: identical hashes, so the
    // hash depends on the transaction, not on how the secret was supplied.
    const ra = await scenario(a);
    const rb = await scenario(b);
    expect(ra.paid.hash).toBe(rb.paid.hash);
    expect(ra.paid.hash).not.toContain(ra.payer.secret);
  });

  it('charges fees and keeps the reserve, like Stellar', async () => {
    const gateway = new FakeStellarGateway();
    const { payer, escrow } = await scenario(gateway);

    const payerAccount = await gateway.getAccount(payer.publicKey);
    // 10000 - 5 (starting balance) - 2 (payment) - 2 fees of 0.00001
    expect(balanceOf(payerAccount!)).toBe('9992.9999800');
    expect(BigInt(payerAccount!.sequence) % 4294967296n).toBe(2n);

    // The escrow holds 7 XLM but must keep 1 XLM of reserve.
    await expect(
      gateway.sendPayment({
        sourceSecret: escrow.secret,
        destination: payer.publicKey,
        amount: '6.5',
      }),
    ).rejects.toMatchObject({ code: 'STELLAR_UNDERFUNDED' });
    await expect(
      gateway.sendPayment({
        sourceSecret: escrow.secret,
        destination: payer.publicKey,
        amount: '5.9',
      }),
      // The refused payment paid its fee but, in the fake, took no ledger:
      // only applied transactions are recorded.
    ).resolves.toMatchObject({ ledger: 3 });
  });

  it('lets a trustline holder receive an issued asset', async () => {
    const gateway = new FakeStellarGateway();
    const { payer, escrow } = await scenario(gateway);
    const asset = { code: 'PETAD', issuer: payer.publicKey };

    gateway.addTrustline(escrow.publicKey, asset);
    await gateway.sendPayment({
      sourceSecret: payer.secret,
      destination: escrow.publicKey,
      amount: '25',
      asset,
    });

    const account = await gateway.getAccount(escrow.publicKey);
    expect(balanceOf(account!, asset)).toBe('25.0000000');
  });

  it('refuses a starting balance below the reserve', async () => {
    const gateway = new FakeStellarGateway();
    const payer = gateway.generateKeypair();
    gateway.fund(payer.publicKey);

    await expect(
      gateway.createAccount({
        sourceSecret: payer.secret,
        destination: gateway.generateKeypair().publicKey,
        startingBalance: '0.5',
      }),
    ).rejects.toMatchObject({
      code: 'STELLAR_INSUFFICIENT_BALANCE',
      resultCode: 'op_low_reserve',
    });
  });

  describe('scripted failures', () => {
    it.each([
      ['tx_bad_seq', 'STELLAR_BAD_SEQUENCE', true],
      ['op_underfunded', 'STELLAR_UNDERFUNDED', false],
      ['timeout', 'STELLAR_TIMEOUT', true],
      ['rate_limited', 'STELLAR_RATE_LIMITED', true],
      ['unavailable', 'STELLAR_UNAVAILABLE', true],
    ])('%s fails the next call as %s', async (failure, code, retryable) => {
      const gateway = new FakeStellarGateway();
      const payer = gateway.generateKeypair();
      gateway.fund(payer.publicKey);
      const escrow = gateway.generateKeypair();
      gateway.failNext('createAccount', failure);

      const attempt = () =>
        gateway.createAccount({
          sourceSecret: payer.secret,
          destination: escrow.publicKey,
          startingBalance: '2',
        });

      const error = await attempt().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(StellarException);
      expect(error).toMatchObject({ code, retryable });
      // Only the scripted call fails, and it changed nothing.
      await expect(gateway.getAccount(escrow.publicKey)).resolves.toBeNull();
      await expect(attempt()).resolves.toMatchObject({ ledger: 1 });
    });

    it('fails as many calls as asked, then recovers', async () => {
      const gateway = new FakeStellarGateway();
      gateway.failNext('getAccount', 'timeout', 2);
      const key = gateway.generateKeypair().publicKey;

      await expect(gateway.getAccount(key)).rejects.toMatchObject({
        code: 'STELLAR_TIMEOUT',
      });
      await expect(gateway.getAccount(key)).rejects.toMatchObject({
        code: 'STELLAR_TIMEOUT',
      });
      await expect(gateway.getAccount(key)).resolves.toBeNull();
    });
  });
});
