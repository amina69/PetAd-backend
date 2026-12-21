import { Injectable } from '@nestjs/common';

@Injectable()
export class StatusService {
  getStatus(entityType: string, id: idString = '') {
    const currentStatus =
      entityType.toUpperCase() === 'ADOPTION' ? 'PENDING' :
      entityType.toUpperCase() === 'CUSTODY' ? 'ACTIVE' :
      entityType.toUpperCase() === 'ESCROW' ? 'FUNDED' :
      entityType.toUpperCase() === 'DISPUTE' ? 'OPEN' :
      entityType.toUpperCase() === 'DOCUMENT' ? 'PENDING_VERIFICATION' : 'IN_PROGRESS';
    return {
      current: currentStatus,
      steps: [{ name: 'Step 1', completed: true }],
      nextActions: ['Action 1'],
      updatedAt: new Date().toISOString(),
      isTerminal: false,
    };
  }
}
type idString = string;
