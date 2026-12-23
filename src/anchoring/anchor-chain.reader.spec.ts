import { ServiceUnavailableException } from '@nestjs/common';
import { HorizonAnchorChainReader, decodeRoot } from './anchor-chain.reader';

const ROOT = 'ab'.repeat(32);
const TX = 'c'.repeat(64);

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('decodeRoot', () => {
  it('reads 32 raw bytes and 64 ASCII hex characters', () => {
    expect(decodeRoot(Buffer.from(ROOT, 'hex').toString('base64'))).toBe(ROOT);
    expect(decodeRoot(Buffer.from(ROOT.toUpperCase()).toString('base64'))).toBe(
      ROOT,
    );
  });

  it('ignores anything else', () => {
    expect(decodeRoot(null)).toBeNull();
    expect(decodeRoot(Buffer.from('short').toString('base64'))).toBeNull();
  });
});

describe('HorizonAnchorChainReader', () => {
  const fetchMock = jest.fn<Promise<Response>, [string, RequestInit?]>();
  const realFetch = global.fetch;

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });
  afterAll(() => {
    global.fetch = realFetch;
  });

  const reader = new HorizonAnchorChainReader({
    get: (key: string) => (key === 'stellar.network' ? 'testnet' : undefined),
  } as never);

  it('reads the memo hash and petad manage_data roots of a transaction', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, {
          hash: TX,
          ledger: 42,
          created_at: '2026-12-01T10:00:00Z',
          source_account: 'GPLATFORM',
          successful: true,
          memo_type: 'hash',
          memo: Buffer.from(ROOT, 'hex').toString('base64'),
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, {
          _embedded: {
            records: [
              {
                type: 'manage_data',
                name: 'petad:v1:batch-1',
                value: Buffer.from('cd'.repeat(32), 'hex').toString('base64'),
              },
              {
                type: 'manage_data',
                name: 'unrelated',
                value: Buffer.from(ROOT, 'hex').toString('base64'),
              },
              { type: 'payment' },
            ],
          },
        }),
      );

    const tx = await reader.readTransaction(TX);

    expect(fetchMock.mock.calls[0][0]).toBe(
      `https://horizon-testnet.stellar.org/transactions/${TX}`,
    );
    expect(tx).toEqual({
      hash: TX,
      ledger: 42,
      createdAt: new Date('2026-12-01T10:00:00Z'),
      sourceAccount: 'GPLATFORM',
      successful: true,
      roots: [
        { source: 'memo', root: ROOT },
        {
          source: 'manage_data',
          key: 'petad:v1:batch-1',
          root: 'cd'.repeat(32),
        },
      ],
    });
  });

  it('returns null for an unknown transaction', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(404, { status: 404 }));
    await expect(reader.readTransaction(TX)).resolves.toBeNull();
  });

  it('reports Horizon errors and network failures as 503', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(500, {}));
    await expect(reader.readTransaction(TX)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    fetchMock.mockRejectedValueOnce(new Error('ECONNRESET'));
    await expect(reader.readTransaction(TX)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
