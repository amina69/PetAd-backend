import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { StatusResponseDto } from '../status.dto';

@Injectable()
export class DisputeStatusAdapter {
  constructor(private readonly prisma: PrismaService) {}

  async getStatus(id: string): Promise<StatusResponseDto> {
    const dispute = await (this.prisma as any).dispute.findUnique({
      where: { id },
    });
    if (!dispute) {
      throw new NotFoundException(`Dispute with id ${id} not found`);
    }

    const current = dispute.status;
    const steps = ['OPEN', 'MEDIATION', 'RESOLVED'];
    const terminalStatuses = ['RESOLVED', 'CLOSED'];
    const isTerminal = terminalStatuses.includes(current);

    let nextActions: string[] = [];
    if (current === 'OPEN') {
      nextActions = ['mediate', 'resolve'];
    } else if (current === 'MEDIATION') {
      nextActions = ['resolve', 'close'];
    }

    return {
      current,
      steps,
      nextActions,
      updatedAt: dispute.updatedAt.toISOString(),
      isTerminal,
    };
  }
}
