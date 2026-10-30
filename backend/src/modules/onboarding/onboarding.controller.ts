import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsNumber, IsOptional, IsString, MinLength } from 'class-validator';
import { Type } from 'class-transformer';
import { OnboardingService } from './onboarding.service';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Public } from '../../common/decorators/public.decorator';

class CreateCaseDto {
  @IsString() candidateName: string;
  @IsString() candidateEmail: string;
  @IsOptional() @IsString() candidatePhone?: string;
  @IsString() designation: string;
  @IsString() departmentId: string;
  @IsString() managerId: string;
  @IsIn(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN']) employmentType: string;
  @Type(() => Number) @IsNumber() proposedCtc: number;
  @IsString() joiningDate: string;
  @IsString() locationId: string;
  @IsOptional() @Type(() => Number) @IsNumber() probationMonths?: number;
  @IsOptional() @IsString() recruitmentNotes?: string;
  @IsOptional() @IsString() project?: string;
}

class UploadDocDto {
  @IsString() type: string;
  @IsString() storageKey: string;
  @IsString() fileName: string;
}

class ReviewDocDto {
  @IsString() type: string;
  @IsIn(['VERIFIED', 'REJECTED', 'UNDER_REVIEW']) decision: string;
  @IsOptional() @IsString() comment?: string;
}

class BgvDto {
  @IsString() check: string;
  @IsIn(['NOT_STARTED', 'IN_PROGRESS', 'VERIFIED', 'EXCEPTION', 'FAILED']) status: string;
  @IsOptional() @IsString() comment?: string;
  @IsOptional() @IsString() evidenceKey?: string;
}

class WithdrawDto {
  @IsString() @MinLength(5) reason: string;
}

class RespondDto {
  @IsBoolean() accept: boolean;
  @IsOptional() @IsString() note?: string;
}

@ApiTags('onboarding')
@ApiBearerAuth()
@Controller('onboarding')
export class OnboardingController {
  constructor(private svc: OnboardingService) {}

  @Get('cases')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'MANAGER')
  list(@Query('status') status?: string) {
    return this.svc.listCases(status);
  }

  @Post('cases')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateCaseDto) {
    return this.svc.createCase(user, dto);
  }

  @Get('cases/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'MANAGER')
  get(@Param('id') id: string) {
    return this.svc.getCase(id);
  }

  @Post('cases/:id/documents')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  uploadDoc(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UploadDocDto) {
    return this.svc.uploadDocument(user, id, dto);
  }

  @Post('cases/:id/documents/review')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  reviewDoc(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ReviewDocDto) {
    return this.svc.reviewDocument(user, id, dto.type, dto.decision as any, dto.comment);
  }

  @Post('cases/:id/bgv')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  bgv(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: BgvDto) {
    return this.svc.updateBgv(user, id, dto.check, dto.status as any, dto.comment, dto.evidenceKey);
  }

  @Post('cases/:id/loi/send')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  sendLoi(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.sendLoi(user, id);
  }

  @Post('cases/:id/joining-email')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  joiningEmail(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.sendJoiningEmail(user, id);
  }

  @Post('cases/:id/tasks/:taskCode/complete')
  completeTask(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('taskCode') taskCode: string,
  ) {
    return this.svc.completeTask(user, id, taskCode);
  }

  @Post('cases/:id/activate')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  activate(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.activate(user, id);
  }

  @Post('cases/:id/withdraw')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  withdraw(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: WithdrawDto) {
    return this.svc.withdraw(user, id, dto.reason);
  }
}

/** Public candidate endpoints — guarded by expiring LOI tokens instead of auth. */
@ApiTags('onboarding')
@Controller('onboarding/candidate')
export class CandidateOnboardingController {
  constructor(private svc: OnboardingService) {}

  @Public()
  @Get(':token')
  view(@Param('token') token: string) {
    return this.svc.candidateView(token);
  }

  @Public()
  @Post(':token/respond')
  respond(@Param('token') token: string, @Body() dto: RespondDto) {
    return this.svc.candidateRespond(token, dto.accept, dto.note);
  }
}
