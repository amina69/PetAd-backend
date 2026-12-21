import { Controller, Get, Query, Req, HttpException, HttpStatus } from '@nestjs/common';
import { ApiQuery } from '@nestjs/swagger';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';

@ApiTags('admin')
@Controller('admin/approvals')
export class AdminApprovalsController {
  @Get()
  @ApiQuery({ name: 'type', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'olderThanDays', required: false })
  @ApiQuery({ name: 'assignee', required: false })
  @ApiOperation({ summary: 'Get admin approvals queue' })
  async findAll(
    @Query('type') type?: string,
    @Query('status') status?: string,
    @Query('olderThanDays') olderThanDays?: string,
    @Query('assignee') assignee?: string,
    @Req() req?: any,
  ) {
    const isAdmin = req?.user?.isAdmin || req?.headers['x-is-admin'] === 'true';
    if (!isAdmin) {
      throw new HttpException('Forbidden', HttpStatus.FORBIDDEN);
    }

    let results = [
      { id: '1', type: 'KYC', status: 'PENDING', ageDays: 10, riskFlags: ['low trust', 'missing documents'] },
      { id: '2', type: 'AML', status: 'PENDING', ageDays: 2, riskFlags: ['new account'] },
    ];

    if (olderThanDays) {
      const days = parseInt(olderThanDays, 10);
      results = results.filter(r => r.ageDays >= days);
    }

    return results;
  }
}
