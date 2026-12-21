import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { StatusResponseDto } from '../status.dto';

@Injectable()
export class AdoptionStatusAdapter {
  constructor(private readonly prisma: PrismaService) {}

  async getStatus(id: string): Promise<StatusResponseDto> {
    const adoption = await this.prisma.adoption.findUnique({
      where: { id },
    });
    if (!adoption) {
      throw new NotFoundException(`Adoption with id ${id} not found`);
    }

    const current = adoption.status;
    const steps = ['PENDING', 'APPROVED', 'ESCROW_FUNDED', 'COMPLETED'];
    const terminalStatuses = ['COMPLETED', 'REJECTED', 'CANCELLED'];
    const isTerminal = terminalStatuses.includes(current);

    let nextActions: string[] = [];
    if (current === 'PENDING') {
      nextActions = ['approve', 'reject', 'cancel'];
    } else if (current === 'APPROVED') {
      nextActions = ['fund_escrow', 'cancel'];
    } else if (current === 'ESCROW_FUNDED') {
      nextActions = ['complete'];
    }

    return {
      current,
      steps,
      nextActions,
      updatedAt: adoption.updatedAt.toISOString(),
      isTerminal,
    };
  }
}
