import {
  Controller,
  Get,
  Query,
  UseGuards,
  Req,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../auth/enums/role.enum';
import { AdminApprovalsService } from './services/admin-approvals.service';
import { AdminApprovalsQueryDto } from './dto/admin-approvals-query.dto';

@ApiTags('admin:approvals')
@ApiBearerAuth('JWT-auth')
@Controller('admin/approvals')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminApprovalsController {
  constructor(private readonly adminApprovalsService: AdminApprovalsService) {}

  @Get()
  @ApiOperation({ summary: 'Admin approval queue with filters, pagination, and risk flags' })
  async getApprovals(@Query() query: AdminApprovalsQueryDto) {
    return this.adminApprovalsService.getApprovals(query);
  }

  @Get('counts')
  @ApiOperation({ summary: 'Approval queue counts for dashboard cards' })
  async getCounts() {
    return this.adminApprovalsService.getCounts();
  }
}
