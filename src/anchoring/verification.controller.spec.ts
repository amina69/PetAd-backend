import { BadRequestException } from '@nestjs/common';
import { VerificationController } from './verification.controller';
import type { VerifyProofDto } from './dto/verify-proof.dto';

describe('VerificationController', () => {
  const anchors = { verify: jest.fn().mockResolvedValue({ valid: true }) };
  const proofs = { verify: jest.fn().mockResolvedValue({ valid: false }) };
  const controller = new VerificationController(
    anchors as never,
    proofs as never,
  );
  const hash = 'f'.repeat(64);

  beforeEach(() => jest.clearAllMocks());

  it('verifies an inclusion proof against the anchor', async () => {
    await controller.verify({
      eventHash: hash,
      path: [{ hash, position: 'left' }],
      txHash: hash,
      batchId: 'b-1',
    });

    expect(anchors.verify).toHaveBeenCalledWith({
      eventHash: hash,
      path: [{ hash, position: 'left' }],
      txHash: hash,
      merkleRoot: undefined,
      batchId: 'b-1',
    });
    expect(proofs.verify).not.toHaveBeenCalled();
  });

  it('keeps verifying trust proof bundles', async () => {
    const bundle = {
      version: 'trust-proof-v1',
      userId: 'u-1',
      algorithmVersion: 'trust-v1',
      score: 60,
      eventIds: [],
      proofs: [],
      rootHash: hash,
    } as VerifyProofDto;

    await controller.verify(bundle);

    expect(proofs.verify).toHaveBeenCalledWith(bundle);
    expect(anchors.verify).not.toHaveBeenCalled();
  });

  it('rejects a body mixing both kinds of proof', () => {
    expect(() =>
      controller.verify({
        eventHash: hash,
        path: [],
        txHash: hash,
        rootHash: hash,
      }),
    ).toThrow(BadRequestException);
  });
});
