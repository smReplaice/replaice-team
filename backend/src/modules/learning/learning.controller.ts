import {
  Body, Controller, Get, Param, Post, Query, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsArray, IsIn, IsObject, IsOptional, IsString } from 'class-validator';
import { LearningService } from './learning.service';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { isHRorDir } from './learning.service';

class CreateTrainingDto {
  @IsString() title: string;
  @IsString() category: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsObject() assessmentConfig?: any;
  @IsOptional() minViewSecondsPerSlide?: number;
  @IsOptional() mandatory?: boolean;
  @IsOptional() requireAcknowledgment?: boolean;
  @IsOptional() enableCertificate?: boolean;
  @IsOptional() estimatedMinutes?: number;
  @IsOptional() objectives?: string;
}

class AssignDto {
  @IsString() trainingId: string;
  @IsOptional() @IsArray() employeeIds?: string[];
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() allActive?: boolean;
  @IsOptional() @IsString() dueDate?: string;
  @IsOptional() mandatory?: boolean;
  @IsOptional() @IsString() priority?: string;
}

@ApiTags('learning')
@ApiBearerAuth()
@Controller('learning')
export class LearningController {
  constructor(private svc: LearningService) {}

  // ---------- program management ----------
  @Post('trainings')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateTrainingDto) {
    return this.svc.createProgram(user, dto as any);
  }

  @Get('trainings')
  list(@CurrentUser() user: AuthUser, @Query('status') status?: string) {
    return this.svc.listPrograms(user, status);
  }

  @Get('trainings/:id')
  get(@Param('id') id: string) {
    return this.svc.getProgram(id);
  }

  @Post('trainings/:id/upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 100 * 1024 * 1024 } }))
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP', 'MANAGER')
  upload(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.svc.uploadPresentation(user, id, {
      buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype,
    });
  }

  @Get('trainings/:id/conversion')
  conversion(@Param('id') id: string) {
    return this.svc.conversionStatus(id);
  }

  @Post('trainings/:id/publish')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  publish(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.publish(user, id);
  }

  @Post('trainings/:id/assign')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP', 'MANAGER')
  assign(@CurrentUser() user: AuthUser, @Body() dto: AssignDto) {
    return this.svc.assign(user, dto as any);
  }

  @Get('trainings/:id/analytics')
  analyticsFor(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.analytics(user, id);
  }

  @Get('analytics')
  analytics(@CurrentUser() user: AuthUser, @Query('trainingId') trainingId?: string) {
    return this.svc.analytics(user, trainingId);
  }

  @Get('learners')
  learners(@CurrentUser() user: AuthUser, @Query('trainingId') trainingId?: string, @Query('status') status?: string) {
    return this.svc.learners(user, trainingId, status);
  }

  // ---------- employee side ----------
  @Get('my-trainings')
  myTrainings(@CurrentUser() user: AuthUser) {
    return this.svc.myTrainings(user);
  }

  @Get('assignments/:id/slides/:slideNumber')
  getSlide(
    @CurrentUser() user: AuthUser,
    @Param('id') assignmentId: string,
    @Param('slideNumber') slideNumber: number,
  ) {
    return this.svc.getSlide(user, assignmentId, Number(slideNumber));
  }

  @Post('assignments/:id/slides/:slideNumber/complete')
  completeSlide(
    @CurrentUser() user: AuthUser,
    @Param('id') assignmentId: string,
    @Param('slideNumber') slideNumber: number,
    @Body('viewSeconds') viewSeconds?: number,
  ) {
    return this.svc.completeSlide(user, assignmentId, Number(slideNumber), viewSeconds);
  }

  @Get('assignments/:id/resume')
  resume(@CurrentUser() user: AuthUser, @Param('id') assignmentId: string) {
    return this.svc.resume(user, assignmentId);
  }

  @Post('assignments/:id/acknowledge')
  acknowledge(@CurrentUser() user: AuthUser, @Param('id') assignmentId: string) {
    return this.svc.acknowledge(user, assignmentId);
  }

  @Post('assignments/:id/assessment')
  submitAssessment(@CurrentUser() user: AuthUser, @Param('id') assignmentId: string, @Body('answers') answers: number[][]) {
    return this.svc.submitAssessment(user, assignmentId, answers);
  }
}
