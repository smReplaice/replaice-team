import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { TasksService } from './tasks.service';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@ApiTags('tasks')
@ApiBearerAuth()
@Controller('tasks')
export class TasksController {
  constructor(private svc: TasksService) {}

  @Get('permissions/me')
  myPermissions(@CurrentUser() user: AuthUser) {
    return this.svc.effectivePermissions(user);
  }

  @Get('assignable')
  assignable(@CurrentUser() user: AuthUser) {
    return this.svc.assignableEmployees(user);
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: any) {
    return this.svc.list(user, q);
  }

  @Get('summary')
  summary(@CurrentUser() user: AuthUser, @Query('date') date: string, @Query('employeeId') employeeId?: string) {
    return this.svc.summary(user, date, employeeId);
  }

  @Get('eod')
  eod(@CurrentUser() user: AuthUser, @Query('from') from: string, @Query('to') to: string) {
    return this.svc.listEod(user, from || '2000-01-01', to || '2999-12-31');
  }

  @Post('eod')
  submitEod(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.svc.submitEod(user, dto);
  }

  @Get('analytics')
  analytics(@CurrentUser() user: AuthUser, @Query() q: any) {
    return this.svc.analytics(user, q);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.svc.create(user, dto);
  }

  @Post('assign')
  assign(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.svc.assign(user, dto);
  }

  @Post('bulk')
  bulk(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.svc.bulk(user, dto.ids, dto.action, dto.value);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() patch: any) {
    return this.svc.update(user, id, patch);
  }

  @Post(':id/progress')
  progress(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.svc.setProgress(user, id, Number(dto.progress), dto.note);
  }

  @Post(':id/status')
  status(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.svc.setStatus(user, id, dto.status, dto);
  }

  @Post(':id/complete')
  complete(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.svc.complete(user, id, dto?.note);
  }

  @Post(':id/reopen')
  reopen(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.svc.reopen(user, id, dto.reason, Number(dto.progress || 0));
  }

  @Post(':id/comment')
  comment(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.svc.comment(user, id, dto.text);
  }

  @Post(':id/duplicate')
  duplicate(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.duplicate(user, id);
  }

  @Post(':id/reassign')
  reassign(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.svc.reassign(user, id, dto.employeeId, dto.reason);
  }

  // ---------- admin: permission configuration ----------

  @Get('admin/permissions')
  listConfig(@CurrentUser() user: AuthUser) {
    return this.svc.listConfig(user);
  }

  @Post('admin/permissions')
  saveConfig(@CurrentUser() user: AuthUser, @Body() row: any) {
    return this.svc.saveConfig(user, row);
  }

  @Delete('admin/permissions/:id')
  deleteConfig(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.deleteConfig(user, id);
  }
}
