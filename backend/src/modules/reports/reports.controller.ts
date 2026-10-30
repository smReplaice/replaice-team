import { Controller, Get, Header, Param, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ReportsService } from './reports.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUser } from '../../common/constants';
import { Roles } from '../../common/decorators/roles.decorator';

@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(private svc: ReportsService) {}

  @Get('headcount')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  headcount() {
    return this.svc.headcount();
  }

  @Get('leave-utilization')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  leaveUtilization() {
    return this.svc.leaveUtilization();
  }

  @Get('attendance')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP', 'MANAGER')
  attendance(@Query('from') from: string, @Query('to') to: string) {
    return this.svc.attendanceSummary(from || '2000-01-01', to || '2100-01-01');
  }

  @Get('reimbursements')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP', 'FINANCE')
  reimbursements(@Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.reimbursements(from, to);
  }

  @Get('lifecycle')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  lifecycle() {
    return this.svc.lifecycle();
  }

  @Get('export/:report')
  async export(@CurrentUser() user: AuthUser, @Param('report') report: string, @Res() res: Response) {
    const { csv, filename } = await this.svc.export(user, report);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }
}
