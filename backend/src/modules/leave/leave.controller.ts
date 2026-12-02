import { Body, Controller, Get, Param, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsDateString, IsOptional, IsString, MinLength } from 'class-validator';
import { LeaveService } from './leave.service';
import { SandwichLeaveService } from './sandwich-leave.service';
import { EarnedLeaveEligibilityService } from './earned-leave-eligibility.service';
import { HolidaysService } from '../holidays/holidays.service';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

class CreateRequestDto {
  @IsString() leaveTypeId: string;
  @IsDateString() startDate: string;
  @IsDateString() endDate: string;
  @IsOptional() @IsBoolean() halfDay?: boolean;
  @IsString() @MinLength(5) reason: string;
  @IsOptional() @IsString() attachmentKey?: string;
  @IsOptional() @IsString() backupContactId?: string;
  @IsOptional() @IsString() hrOverrideReason?: string;
}

class DecideDto {
  @IsBoolean() approve: boolean;
  @IsOptional() @IsString() comment?: string;
}

@ApiTags('leave')
@ApiBearerAuth()
@Controller('leave')
export class LeaveController {
  constructor(
    private svc: LeaveService,
    private sandwich: SandwichLeaveService,
    private eligibility: EarnedLeaveEligibilityService,
    private holidays: HolidaysService,
  ) {}

  @Get('types')
  types() {
    return this.svc.listTypes();
  }

  @Post('types')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  createType(@Body() dto: Record<string, any>) {
    return this.svc.createType(dto);
  }

  @Patch('types/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  updateType(@Param('id') id: string, @Body() patch: Record<string, any>) {
    return this.svc.updateType(id, patch);
  }

  @Get('policy')
  getPolicy() {
    return this.sandwich.getPolicy();
  }

  @Patch('policy')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  updatePolicy(@CurrentUser() user: AuthUser, @Body() patch: Record<string, any>) {
    return this.sandwich.updatePolicy(patch);
  }

  @Get('eligibility')
  myEligibility(@CurrentUser() user: AuthUser) {
    return this.eligibility.check(user.employeeId || 'none');
  }

  @Post('sandwich/analyze')
  async analyzeSandwich(
    @CurrentUser() user: AuthUser,
    @Body() dto: { leaveTypeCode: string; startDate: string; endDate: string },
  ) {
    const holidays = await this.holidays.holidayMap(new Date().getUTCFullYear());
    const existing = await this.svc.listRequests(user, 'mine');
    const approvedLeaves = (existing || [])
      .filter(r => r.status === 'APPROVED')
      .map(r => ({
        startDate: r.startDate,
        endDate: r.endDate,
        leaveTypeCode: r.leaveTypeCode,
        status: r.status,
      }));
    return this.sandwich.analyzeSandwich({
      employeeId: user.employeeId || 'none',
      leaveTypeCode: dto.leaveTypeCode,
      startDate: dto.startDate,
      endDate: dto.endDate,
      holidays,
      existingApprovedLeaves: approvedLeaves,
    });
  }

  @Get('balance')
  balance(@CurrentUser() user: AuthUser) {
    return this.svc.balance(user.employeeId);
  }

  @Get('balances')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  balances() {
    return this.svc.allBalances();
  }

  @Get('ledger')
  ledger(@CurrentUser() user: AuthUser, @Query('employeeId') employeeId?: string) {
    return this.svc.ledgerFor(user, employeeId);
  }

  @Get('balance-dashboard')
  balanceDashboard(@CurrentUser() user: AuthUser, @Query('employeeId') employeeId?: string) {
    return this.svc.balanceDashboard(user, employeeId);
  }

  @Post('accrual/attendance')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  runAttendanceAccrual(@CurrentUser() user: AuthUser) {
    return this.svc.runAttendanceAccrual(user.userId);
  }

  // ---------------- historical leave regularization ----------------

  @Post('historical/preview-file')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  previewFile(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File) {
    return this.svc.previewHistoricalFile(user, file);
  }

  @Post('historical/preview')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  previewRows(@CurrentUser() user: AuthUser, @Body() dto: { rows: any[] }) {
    return this.svc.previewHistorical(user, dto.rows);
  }

  @Post('historical/confirm')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  confirm(@CurrentUser() user: AuthUser, @Body() dto: { rows: any[] }) {
    return this.svc.confirmHistorical(user, dto.rows);
  }

  @Get('historical')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  listHistorical(@CurrentUser() user: AuthUser, @Query('employeeId') employeeId?: string) {
    return this.svc.listHistorical(user, employeeId);
  }

  @Post('historical/:id/reverse')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  reverse(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { reason: string }) {
    return this.svc.reverseHistorical(user, id, dto.reason);
  }

  @Get('encashment')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  encashment(@CurrentUser() user: AuthUser, @Query('employeeId') employeeId: string) {
    return this.svc.encashment(user, employeeId);
  }

  @Get('requests')
  requests(
    @CurrentUser() user: AuthUser,
    @Query('scope') scope: 'mine' | 'team' | 'all' = 'mine',
    @Query('status') status?: string,
  ) {
    return this.svc.listRequests(user, scope, status);
  }

  @Post('requests')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateRequestDto) {
    return this.svc.createRequest(user, dto);
  }

  @Post('requests/:id/decision')
  decide(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: DecideDto) {
    return this.svc.decide(user, id, dto.approve, dto.comment);
  }

  @Post('requests/:id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.cancel(user, id);
  }

  @Post('admin/accrual')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  accrual(@CurrentUser() user: AuthUser, @Query('period') period?: string) {
    const p = period || new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 7);
    return this.svc.runAccrual(p, user.userId);
  }

  @Post('admin/carry-forward')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  carryForward(@Query('year') year?: string, @Query('max') max?: string) {
    return this.svc.runCarryForward(Number(year || new Date().getUTCFullYear()), Number(max || 15));
  }
}
