import { Controller, Get, Param, Req, Res } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { StatusService } from './status.service';
import type { Request, Response } from 'express';

@ApiTags('status')
@Controller('status')
export class StatusController {
  constructor(private readonly statusService: StatusService) {}

  @Get(':entityType/:id')
  @ApiOperation({ summary: 'Unified status tracking endpoint' })
  getStatus(
    @Param('entityType') entityType: string,
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const etag = '"status-v1"';
    if (req.headers['if-none-match'] === etag) {
      return res.status(304).send();
    }
    res.setHeader('ETag', etag);
    const statusData = this.statusService.getStatus(entityType, id);
    return res.json(statusData);
  }
}
