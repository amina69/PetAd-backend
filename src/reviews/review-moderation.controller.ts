import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsString, Matches, MaxLength } from 'class-validator';
import {
  CurrentUser,
  type CurrentUserPayload,
} from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../auth/enums/role.enum';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ListReviewsQueryDto } from './dto/review.dto';
import { ReviewModerationService } from './review-moderation.service';

export enum ReviewAction {
  HIDE = 'hide',
  RESTORE = 'restore',
  DELETE = 'delete',
}

export class ReviewDecisionDto {
  @IsEnum(ReviewAction)
  action: ReviewAction;

  @IsString()
  @Matches(/\S/)
  @MaxLength(500)
  reason: string;
}

@ApiTags('Reviews')
@ApiBearerAuth('JWT-auth')
@Controller('admin/reviews')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class ReviewModerationController {
  constructor(private readonly moderation: ReviewModerationService) {}

  @Get('reports')
  @ApiOperation({ summary: 'List unresolved review reports (admin only)' })
  list(@Query() query: ListReviewsQueryDto) {
    return this.moderation.list(query.page ?? 1, query.limit ?? 20);
  }

  @Patch(':id/moderation')
  @ApiOperation({
    summary: 'Hide, restore, or soft-delete a review (admin only)',
  })
  decide(
    @Param('id') id: string,
    @CurrentUser() admin: CurrentUserPayload,
    @Body() decision: ReviewDecisionDto,
  ) {
    return this.moderation.decide(
      id,
      admin.userId,
      decision.action,
      decision.reason.trim(),
    );
  }
}
