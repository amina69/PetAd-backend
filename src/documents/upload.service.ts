import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DEFAULT_MAX_FILE_SIZE_BYTES,
  UploadFileInput,
  ValidatedUpload,
  validateUploadFile,
} from './validators/upload-validation';
import { UploadKind } from './validators/upload-rules';

@Injectable()
export class UploadService {
  constructor(
    @Optional() private readonly configService?: ConfigService,
  ) {}

  /** Reads the size limit from config, falling back to MAX_FILE_SIZE. */
  getMaxFileSize(): number {
    const configured =
      this.configService?.get<number>('upload.maxFileSize') ??
      (process.env.MAX_FILE_SIZE
        ? Number(process.env.MAX_FILE_SIZE)
        : undefined);
    return typeof configured === 'number' &&
      Number.isFinite(configured) &&
      configured > 0
      ? configured
      : DEFAULT_MAX_FILE_SIZE_BYTES;
  }

  validateFile(
    file: UploadFileInput,
    kind: UploadKind = 'document',
  ): ValidatedUpload {
    return validateUploadFile(file, kind, this.getMaxFileSize());
  }

  /**
   * Validates every file before any bytes are stored, so a batch with one bad
   * file does not leave partial uploads behind.
   */
  validateFiles(
    files: UploadFileInput[],
    kind: UploadKind = 'document',
  ): ValidatedUpload[] {
    return (files ?? []).map((file) => this.validateFile(file, kind));
  }
}
