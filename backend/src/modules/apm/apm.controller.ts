import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsNumber, IsObject, IsOptional, IsString, Max, Min } from 'class-validator';
import { ApmService } from './apm.service';
import { AgentService } from './agent.service';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

class FeedbackDto {
  @IsString() employeeId: string;
  @IsOptional() @IsObject() ratings?: Record<string, number>;
  @IsOptional() @IsString() comments?: string;
  @IsOptional() @IsString() improvementSuggestions?: string;
  @IsOptional() @IsString() positiveRecognition?: string;
  @IsOptional() @IsBoolean() submit?: boolean;
}

class MappingPatchDto {
  @IsOptional() @IsString() apmUserId?: string;
  @IsOptional() @IsString() mappingStatus?: string;
}

@ApiTags('apm')
@ApiBearerAuth()
@Controller('apm')
export class ApmController {
  constructor(
    private svc: ApmService,
    private agent: AgentService,
  ) {}

  // ---------- daily intelligence agent ----------
  @Post('agent/run')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  runAgent() {
    return this.agent.runDailyAgent();
  }

  @Get('agent/status')
  agentStatus() {
    return this.agent.agentStatus();
  }

  @Get('my-briefing')
  myBriefing(@CurrentUser() user: AuthUser) {
    return this.agent.myBriefing(user);
  }

  @Post('my-briefing/dismiss')
  dismissBriefing(@CurrentUser() user: AuthUser) {
    return this.agent.dismissBriefing(user);
  }

  @Get('my-monthly-report')
  myMonthlyReport(@CurrentUser() user: AuthUser, @Query('period') period?: string) {
    const p = period || new Date().toISOString().slice(0, 7);
    return this.agent.generateMonthlyReport(user.employeeId || 'none', p);
  }

  // ---------- employee ----------
  @Get('my-tasks')
  myTasks(@CurrentUser() user: AuthUser) {
    return this.svc.myTasks(user);
  }

  @Get('my-performance')
  myPerformance(
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.svc.myPerformance(user, from, to);
  }

  @Get('my-report-card')
  myReportCard(@CurrentUser() user: AuthUser, @Query('period') period?: 'month' | 'quarter' | 'year') {
    return this.svc.myReportCard(user, period || 'month');
  }

  @Get('my-task-feedback')
  myTaskFeedback(@CurrentUser() user: AuthUser) {
    return this.svc.myTaskFeedback(user);
  }

  // ---------- manager ----------
  @Get('team-performance')
  teamPerformance(@CurrentUser() user: AuthUser) {
    return this.svc.teamPerformance(user);
  }

  @Get('employees/:employeeId/tasks')
  employeeTasks(@CurrentUser() user: AuthUser, @Param('employeeId') employeeId: string) {
    return this.svc.employeeTasks(user, employeeId);
  }

  @Post('tasks/:workItemId/feedback')
  saveFeedback(
    @CurrentUser() user: AuthUser,
    @Param('workItemId') workItemId: string,
    @Body() dto: FeedbackDto,
  ) {
    return this.svc.saveFeedback(user, workItemId, dto as any);
  }

  // ---------- HR / director ----------
  @Get('performance/organization')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  organization(@CurrentUser() user: AuthUser) {
    return this.svc.organizationPerformance(user);
  }

  @Get('integration/status')
  status() {
    return this.svc.status();
  }

  @Get('employee-mappings')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  mappings() {
    return this.svc.listMappings();
  }

  @Patch('employee-mappings/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  updateMapping(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: MappingPatchDto) {
    return this.svc.updateMapping(user, id, dto as any);
  }

  @Post('integration/sync')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  sync(@CurrentUser() user: AuthUser) {
    return this.svc.syncWorkItems(user);
  }

  @Post('integration/verify-schema')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  verifySchema() {
    return this.svc.verifySchema();
  }
}
