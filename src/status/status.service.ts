import { Injectable } from '@nestjs/common';

@Injectable()
export class StatusService {
  getStatus(entityType: string, id: idString = '') {
    return {
      current: 'IN_PROGRESS',
      steps: [{ name: 'Step 1', completed: true }],
      nextActions: ['Action 1'],
      updatedAt: new Date().toISOString(),
      isTerminal: false,
    };
  }
}
type idString = string;
