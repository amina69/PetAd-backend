import {
  Controller,
  Delete,
  Get,
  Header,
  Post,
  Param,
  Body,
  Query,
  UseGuards,
  Req,
  StreamableFile,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { Role } from '../auth/enums/role.enum';
import { CheckPolicy } from '../common/policies/check-policy.decorator';
import { PolicyAction, PolicySubject } from '../common/policies/policy.types';
import { DOCUMENT_ENTITY_TYPES, DocumentsService } from './documents.service';
import { Request } from 'express';
import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, IsNotEmpty, IsUUID } from 'class-validator';

export class RejectDocumentDto {
  @IsString()
  @IsNotEmpty()
  reason: string;
}

export class ListDocumentsQueryDto {
  @ApiProperty({ enum: DOCUMENT_ENTITY_TYPES, example: 'ADOPTION' })
  @IsIn(DOCUMENT_ENTITY_TYPES)
  entityType!: (typeof DOCUMENT_ENTITY_TYPES)[number];

  @ApiProperty({ format: 'uuid', description: 'ID of the entity' })
  @IsUUID()
  entityId!: string;
}

interface AuthRequest extends Request {
  user: { userId: string; email: string; role: string; sub?: string };
}

function actor(req: AuthRequest) {
  const userId = req.user?.userId || req.user?.sub;
  if (!userId) throw new UnauthorizedException('User not authenticated');
  return { userId, role: req.user.role };
}

function contentDisposition(fileName: string): string {
  const fallback = fileName.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

@ApiTags('Documents')
@ApiBearerAuth('JWT-auth')
@Controller('documents')
@UseGuards(JwtAuthGuard)
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  @Get()
  @ApiOperation({
    summary: 'List the documents attached to an entity',
    description:
      'Visible to the parties of the entity (e.g. adopter and owner of an adoption) and to admins. Deleted documents are omitted.',
  })
  @ApiResponse({ status: 200, description: 'Documents, newest first' })
  @ApiResponse({ status: 404, description: 'Entity not found' })
  listDocuments(
    @Req() req: AuthRequest,
    @Query() query: ListDocumentsQueryDto,
  ) {
    return this.documentsService.listForEntity(
      query.entityType,
      query.entityId,
      actor(req),
    );
  }

  @Get('admin')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'Get documents queue (Admin only)',
    description:
      'Lists documents optionally filtered by status (e.g. PENDING).',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    description: 'Document status filter',
  })
  @ApiResponse({ status: 200, description: 'Documents queue retrieved' })
  getAdminDocumentsQueue(@Query('status') status?: string) {
    return this.documentsService.findAll(status);
  }

  @Get('download/:token')
  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Download a document through a signed link',
    description:
      'Use the URL returned by GET /documents/:id/download-url. The link is bound to one document and requester and expires after 60-300 seconds; access is checked again on every download.',
  })
  @ApiParam({ name: 'token', description: 'Signed download token' })
  @ApiResponse({ status: 200, description: 'The document file' })
  @ApiResponse({ status: 401, description: 'DOCUMENT_LINK_INVALID' })
  @ApiResponse({ status: 404, description: 'Document not found' })
  @ApiResponse({ status: 410, description: 'DOCUMENT_LINK_EXPIRED' })
  async downloadDocument(
    @Param('token') token: string,
  ): Promise<StreamableFile> {
    const { buffer, fileName, mimeType } =
      await this.documentsService.download(token);
    return new StreamableFile(buffer, {
      type: mimeType,
      disposition: contentDisposition(fileName),
      length: buffer.length,
    });
  }

  @Post(':id/verify')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Verify a document (Admin only)' })
  @ApiResponse({ status: 200, description: 'Document verified successfully' })
  verifyDocument(@Req() req: AuthRequest, @Param('id') id: string) {
    const adminId = req.user.userId || req.user.sub || '';
    return this.documentsService.verifyDocument(id, adminId);
  }

  @Post(':id/reject')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Reject a document with reason (Admin only)' })
  @ApiResponse({ status: 200, description: 'Document rejected successfully' })
  rejectDocument(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() dto: RejectDocumentDto,
  ) {
    const adminId = req.user.userId || req.user.sub || '';
    return this.documentsService.rejectDocument(id, adminId, dto.reason);
  }

  @Get(':id/download-url')
  @CheckPolicy(PolicyAction.READ, PolicySubject.DOCUMENT)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Get a short-lived signed download URL',
    description:
      'Returns a new link on every call, valid for 60-300 seconds (DOCUMENT_DOWNLOAD_URL_TTL_SECONDS). Expired links return 410 and cannot be reused.',
  })
  @ApiParam({ name: 'id', description: 'Document ID' })
  @ApiResponse({
    status: 200,
    description: '{ url, expiresAt, expiresInSeconds }',
  })
  getDownloadUrl(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.documentsService.createDownloadUrl(id, actor(req).userId);
  }

  @Get(':id')
  @CheckPolicy(PolicyAction.READ, PolicySubject.DOCUMENT)
  @ApiOperation({
    summary: 'Get a document',
    description:
      'Readable by its uploader, the parties of the related adoption, or an admin.',
  })
  @ApiParam({ name: 'id', description: 'Document ID' })
  @ApiResponse({ status: 200, description: 'Document found' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'Document not found' })
  getDocument(@Param('id') id: string) {
    return this.documentsService.findOne(id);
  }

  @Delete(':id')
  @CheckPolicy(PolicyAction.DELETE, PolicySubject.DOCUMENT)
  @ApiOperation({
    summary: 'Delete a document (soft delete)',
    description:
      'Allowed for the uploader or an admin. Refused with 409 DOCUMENT_UNDER_REVIEW while the adoption application is being reviewed, and 409 DOCUMENT_UNDER_DISPUTE while it has an open dispute.',
  })
  @ApiParam({ name: 'id', description: 'Document ID' })
  @ApiResponse({ status: 200, description: '{ id, deletedAt }' })
  @ApiResponse({ status: 404, description: 'Document not found' })
  @ApiResponse({
    status: 409,
    description: 'DOCUMENT_UNDER_REVIEW or DOCUMENT_UNDER_DISPUTE',
  })
  deleteDocument(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.documentsService.softDelete(id, actor(req).userId);
  }
}
