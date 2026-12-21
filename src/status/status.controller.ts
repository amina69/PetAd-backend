import { Controller, Get, Param, Req, Res, HttpStatus } from '@nestjs/common';
import { Request, Response } from 'express';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { StatusService } from './status.service';
import { StatusResponseDto } from './status.dto';
import * as crypto from 'crypto';

@ApiTags('status')
@Controller('status')
export class StatusController {
  constructor(private readonly statusService: StatusService) {}

  @Get(':entityType/:id')
  @ApiOperation({ summary: 'Get unified entity status' })
  @ApiResponse({ status: 200, type: StatusResponseDto })
  @ApiResponse({ status: 304, description: 'Not Modified' })
  async getStatus(
    @Param('entityType') entityType: string,
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const statusData = await this.statusService.getEntityStatus(entityType, id);
    
    const hash = crypto
      .createHash('sha1')
      .update(JSON.stringify(statusData))
      .digest('hex');
    const etag = `"${hash}"`;

    res.setHeader('ETag', etag);

    const clientIfNoneMatch = req.headers['if-none-match'];
    if (clientIfNoneMatch === etag) {
      res.status(HttpStatus.NOT_MODIFIED).send();
      return;
    }

    res.status(HttpStatus.OK).json(statusData);
  }
}
