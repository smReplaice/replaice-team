import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsArray, IsIn, IsNumber, IsOptional, IsString, Min, MinLength } from 'class-validator';
import { Type } from 'class-transformer';
import { PerformanceService } from './performance.service';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

class CycleDto {
  @IsString() name: string;
  @IsIn(['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'ANNUAL', 'PROBATION']) type: string;
  @IsString() startDate: string;
  @IsString() endDate: string;
  @IsOptional()
  @IsArray()
  categories?: { name: string; weight: number }[];
}

class GoalDto {
  @IsString() employeeId: string;
  @IsString() @MinLength(5) title: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) weight?: number;
  @IsOptional() @IsString() cycleId?: string;
}

class SelfTextDto {
  @IsString() @MinLength(20) text: string;
}

class HrActionDto {
  @IsIn(['finalize', 'request_changes']) action: 'finalize' | 'request_changes';
}

class ProgressDto {
  @Type(() => Number) @IsNumber() @Min(0) progress: number;
  @IsOptional() @IsString() note?: string;
}

class EvaluateDto {
  @IsArray() scores: { name: string; score: number }[];
  @IsOptional() @IsString() summary?: string;
  @IsOptional() @IsString() strengths?: string;
  @IsOptional() @IsString() improvements?: string;
  @IsOptional() @IsString() recommendations?: string;
}

@ApiTags('performance')
@ApiBearerAuth()
@Controller('performance')
export class PerformanceController {
  constructor(private svc: PerformanceService) {}

  @Get('cycles')
  cycles() {
    return this.svc.listCycles();
  }

  @Post('cycles')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  createCycle(@CurrentUser() user: AuthUser, @Body() dto: CycleDto) {
    return this.svc.createCycle(dto);
  }

  @Patch('cycles/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  updateCycle(@Param('id') id: string, @Body() patch: Record<string, any>) {
    return this.svc.updateCycle(id, patch);
  }

  @Post('cycles/:id/assessments')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  createAssessments(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body('employeeIds') employeeIds: string[]) {
    return this.svc.createAssessments(user, id, employeeIds);
  }

  @Get('goals')
  goals(@CurrentUser() user: AuthUser, @Query('scope') scope: 'mine' | 'team' = 'mine') {
    return this.svc.listGoals(user, scope);
  }

  @Post('goals')
  createGoal(@CurrentUser() user: AuthUser, @Body() dto: GoalDto) {
    return this.svc.createGoal(user, dto);
  }

  @Post('goals/:id/progress')
  progress(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ProgressDto) {
    return this.svc.updateProgress(user, id, dto.progress, dto.note);
  }

  @Post('goals/:id/acknowledge')
  acknowledgeGoal(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.acknowledgeGoal(user, id);
  }

  @Get('assessments')
  assessments(@CurrentUser() user: AuthUser, @Query('scope') scope: 'mine' | 'team' | 'all' = 'mine') {
    return this.svc.listAssessments(user, scope);
  }

  @Get('assessments/me/dashboard')
  myDashboard(@CurrentUser() user: AuthUser) {
    return this.svc.myDashboard(user);
  }

  @Get('assessments/:id')
  getAssessment(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.getAssessment(user, id);
  }

  @Post('assessments/:id/start-self')
  startSelf(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.startSelfAssessment(user, id);
  }

  @Post('assessments/:id/self')
  submitSelf(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: SelfTextDto) {
    return this.svc.submitSelf(user, id, dto.text);
  }

  @Post('assessments/:id/evaluate')
  evaluate(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: EvaluateDto) {
    return this.svc.managerEvaluate(user, id, dto);
  }

  @Post('assessments/:id/hr-review')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  hrReview(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: HrActionDto) {
    return this.svc.hrReview(user, id, dto.action);
  }

  @Post('assessments/:id/acknowledge')
  acknowledge(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.acknowledge(user, id);
  }
}
