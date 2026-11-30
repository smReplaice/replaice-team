import { BadRequestException, Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { S3Service } from './s3.service';

class PresignDto {
  @IsString() @MaxLength(200) fileName: string;
  @IsString() contentType: string;
  @IsIn(['documents', 'invoices', 'avatars', 'policies', 'attachments', 'tickets', 'resumes'])
  purpose: string;
  @IsOptional() @IsString() context?: string;
}

@ApiTags('uploads')
@ApiBearerAuth()
@Controller('uploads')
export class UploadsController {
  constructor(private s3: S3Service) {}

  @Post('presign')
  async presign(@Body() dto: PresignDto) {
    if (!this.s3.validateMime(dto.contentType)) {
      throw new BadRequestException(`Unsupported file type: ${dto.contentType}`);
    }
    const key = this.s3.buildKey(dto.purpose, dto.fileName, dto.context);
    const url = this.s3.storageAvailable()
      ? await this.s3.presignUpload(key, dto.contentType)
      : null;
    return { key, url, available: this.s3.storageAvailable() };
  }

  // keys contain slashes — use a wildcard route param
  @Get('url/*')
  async url(@Req() req: any) {
    const key = decodeURIComponent(String(req.url || '').replace(/^\/api\/uploads\/url\//, '').split('?')[0]);
    if (!key.startsWith('replaice-team/')) {
      throw new BadRequestException('Invalid key');
    }
    return { url: await this.s3.presignDownload(key) };
  }
}
