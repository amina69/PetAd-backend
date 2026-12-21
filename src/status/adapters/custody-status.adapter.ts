import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { StatusResponseDto } from '../status.dto';

@Injectable()
export class CustodyStatusAdapter {
  constructor(private readonly prisma: PrismaService) {}

  async getStatus(id: string): Promise<StatusResponseDto> {
    const custody = await this.prisma.custody.findUnique({
      where: { id },
    });
    if (!custody) {
      throw new NotFoundException(`Custody agreement with id ${id} not found`);
    }

    const current = custody.status;
    const steps = ['PENDING', 'ACTIVE', 'COMPLETED'];
    const terminalStatuses = ['COMPLETED', 'CANCELled', 'REJECTED', 'TERMINATED'];
    const isTerminal = terminalStatuses.includes(current);

    let nextActions: string[] = [];
    if (current === 'PENDING') {
      nextActions = ['approve', 'reject'];
    } else if (current === 'ACTIVE') {
      nextActions = ['terminate', 'complete'];
    }

    return {
      current,
      steps,
      nextActions,
      updatedAt: custody.updatedAt.toISOString(),
      isTerminal,
    };
  }
}
