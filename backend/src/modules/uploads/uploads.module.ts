import { Global, Module } from '@nestjs/common';
import { S3Service } from './s3.service';
import { UploadsController } from './uploads.controller';

@Global()
@Module({
  providers: [S3Service],
  controllers: [UploadsController],
  exports: [S3Service],
})
export class UploadsModule {}
