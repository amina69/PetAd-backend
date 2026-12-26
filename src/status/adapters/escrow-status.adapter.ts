import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { StatusResponseDto } from '../status.dto';

@Injectable()
export class EscrowStatusAdapter {
  constructor(private readonly prisma: PrismaService) {}

  async getStatus(id: string): Promise<StatusResponseDto> {
    const escrow = await this.prisma.escrow.findUnique({
      where: { id },
    });
    if (!escrow) {
      throw new NotFoundException(`Escrow with id ${id} not found`);
    }

    const current = escrow.status;
    const steps = ['PENDING', 'FUNDED', 'RELEASED'];
    const terminalStatuses = ['RELEASED', 'REFUNDED', 'DISPUTED'];
    const isTerminal = terminalStatuses.includes(current);

    let nextActions: string[] = [];
    if (current === ('PENDING' as any)) {
      nextActions = ['fund'];
    } else if (current === 'FUNDED') {
      nextActions = ['release', 'refund', 'dispute'];
    }

    return {
      current,
      steps,
      nextActions,
      updatedAt: escrow.updatedAt.toISOString(),
      isTerminal,
    };
  }
}
