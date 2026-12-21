import { Injectable, BadRequestException } from '@nestjs/common';
import { StatusResponseDto } from './status.dto';
import { AdoptionStatusAdapter } from './adapters/adoption-status.adapter';
import { CustodyStatusAdapter } from './adapters/custody-status.adapter';
import { EscrowStatusAdapter } from './adapters/escrow-status.adapter';
import { DisputeStatusAdapter } from './adapters/dispute-status.adapter';
import { DocumentStatusAdapter } from './adapters/document-status.adapter';

@Injectable()
export class StatusService {
  constructor(
    private readonly adoptionAdapter: AdoptionStatusAdapter,
    private readonly custodyAdapter: CustodyStatusAdapter,
    private readonly escrowAdapter: EscrowStatusAdapter,
    private readonly disputeAdapter: DisputeStatusAdapter,
    private readonly documentAdapter: DocumentStatusAdapter,
  ) {}

  async getEntityStatus(entityType: string, id: string): Promise<StatusResponseDto> {
    const upperType = entityType.toUpperCase();
    switch (upperType) {
      case 'ADOPTION':
        return this.adoptionAdapter.getStatus(id);
      case 'CUSTODY':
        return this.custodyAdapter.getStatus(id);
      case 'ESCROW':
        return this.escrowAdapter.getStatus(id);
      case 'DISPUTE':
        return this.disputeAdapter.getStatus(id);
      case 'DOCUMENT':
        return this.documentAdapter.getStatus(id);
      default:
        throw new BadRequestException(`Unsupported entity type: ${entityType}`);
    }
  }
}
