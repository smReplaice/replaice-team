import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsDateString, IsNumber, IsOptional, IsString, MinLength } from 'class-validator';
import { Type } from 'class-transformer';
import { OffboardingService } from './offboarding.service';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

class ResignDto {
  @IsDateString() resignationDate: string;
  @IsDateString() proposedLastWorkingDay: string;
  @IsString() @MinLength(10) reason: string;
  @IsOptional() @IsString() comments?: string;
  @IsOptional() @IsString() attachmentKey?: string;
}

class ManagerAckDto {
  @IsOptional() @IsString() comment?: string;
  @IsOptional() @IsString() handoverRequirements?: string;
}

class HrConfirmDto {
  @IsDateString() confirmedLastWorkingDay: string;
  @IsOptional() @Type(() => Number) @IsNumber() noticePeriodDays?: number;
}

class SettleDto {
  @IsOptional() @Type(() => Number) @IsNumber() leaveEncashmentDays?: number;
  @IsOptional() @Type(() => Number) @IsNumber() pendingReimbursements?: number;
  @IsOptional() @Type(() => Number) @IsNumber() recoveries?: number;
  @IsOptional() @IsString() notes?: string;
}

@ApiTags('offboarding')
@ApiBearerAuth()
@Controller('offboarding')
export class OffboardingController {
  constructor(private svc: OffboardingService) {}

  @Post('resignations')
  resign(@CurrentUser() user: AuthUser, @Body() dto: ResignDto) {
    return this.svc.submitResignation(user, dto);
  }

  @Get('resignations')
  resignations(@CurrentUser() user: AuthUser) {
    return this.svc.listResignations(user);
  }

  @Post('resignations/:id/manager-ack')
  managerAck(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ManagerAckDto) {
    return this.svc.managerAck(user, id, dto);
  }

  @Post('resignations/:id/hr-confirm')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  hrConfirm(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: HrConfirmDto) {
    return this.svc.hrConfirm(user, id, dto);
  }

  @Get('dashboard')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  dashboard() {
    return this.svc.dashboard();
  }

  @Get('my')
  myOffboarding(@CurrentUser() user: AuthUser) {
    return this.svc.myOffboarding(user);
  }

  @Post('resignations/:id/director-approve')
  @Roles('SUPER_ADMIN', 'LEADERSHIP')
  directorApprove(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { approve: boolean; comment?: string }) {
    return this.svc.directorApprove(user, id, dto.approve, dto.comment);
  }

  @Post('resignations/:id/withdraw')
  withdraw(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { reason: string }) {
    return this.svc.withdraw(user, id, dto.reason);
  }

  @Get('cases')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'FINANCE')
  cases() {
    return this.svc.listCases();
  }

  @Get('cases/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'FINANCE')
  case(@Param('id') id: string) {
    return this.svc.getCase(id);
  }

  @Post('cases/:id/tasks/:taskCode/complete')
  completeTask(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('taskCode') taskCode: string,
    @Body('note') note?: string,
  ) {
    return this.svc.completeTask(user, id, taskCode, note);
  }

  @Post('cases/:id/settle')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'FINANCE')
  settle(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: SettleDto) {
    return this.svc.settle(user, id, dto);
  }

  @Post('cases/:id/deactivate')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  deactivate(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.deactivate(user, id);
  }
}
