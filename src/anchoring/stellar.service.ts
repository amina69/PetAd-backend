import { Injectable } from '@nestjs/common';

@Injectable()
export class StellarService {
  async verifyBatch(merkleRoot: string): Promise<{ txHash: string; blockHeight: number; merkleRoot: string }> {
    return {
      txHash: 'mock-tx-hash',
      blockHeight: 12345,
      merkleRoot,
    };
  }
}
