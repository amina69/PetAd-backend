import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { StatusResponseDto } from '../status.dto';

@Injectable()
export class DocumentStatusAdapter {
  constructor(private readonly prisma: PrismaService) {}

  async getStatus(id: string): Promise<StatusResponseDto> {
    const doc = await this.prisma.document.findUnique({
      where: { id },
    });
    if (!doc) {
      throw new NotFoundException(`Document with id ${id} not found`);
    }

    const current = doc.verificationStatus;
    const steps = ['PENDING_VERIFICATION', 'VERIFIED'];
    const terminalStatuses = ['VERIFIED', 'REJECTED'];
    const isTerminal = terminalStatuses.includes(current);

    let nextActions: string[] = [];
    if (current === 'PENDING_VERIFICATION') {
      nextActions = ['verify', 'reject'];
    }

    return {
      current,
      steps,
      nextActions,
      updatedAt: doc.updatedAt.toISOString(),
      isTerminal,
    };
  }
}
