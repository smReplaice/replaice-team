import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsNumber, IsObject, IsOptional, IsString, MinLength } from 'class-validator';
import { Request } from 'express';
import { AttendanceService } from './attendance.service';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

class CheckInDto {
  @IsIn(['OFFICE', 'WFH', 'FIELD']) workMode: 'OFFICE' | 'WFH' | 'FIELD';
  @IsOptional() @IsString() note?: string;
  @IsOptional() @IsNumber() latitude?: number;
  @IsOptional() @IsNumber() longitude?: number;
  @IsOptional() @IsNumber() gpsAccuracy?: number;
}

class RegularizeDto {
  @IsString() date: string;
  @IsIn([
    'LATE_CORRECTION',
    'MISSING_CHECK_IN',
    'MISSING_CHECK_OUT',
    'WRONG_HALF_DAY',
    'WRONG_LOCATION',
    'TECHNICAL',
  ])
  type: string;
  @IsString() @MinLength(10) reason: string;
  @IsOptional()
  @IsObject()
  corrections?: { checkInAt?: string; checkOutAt?: string; workMode?: string };
}

class DecideDto {
  @IsIn(['APPROVED', 'REJECTED', 'CLARIFY']) decision: 'APPROVED' | 'REJECTED' | 'CLARIFY';
  @IsOptional() @IsString() comment?: string;
}

class OverrideDto {
  @IsString() employeeId: string;
  @IsString() date: string;
  @IsObject() patch: { checkInAt?: string; checkOutAt?: string; workMode?: string; status?: string };
  @IsString() @MinLength(5) reason: string;
}

@ApiTags('attendance')
@ApiBearerAuth()
@Controller('attendance')
export class AttendanceController {
  constructor(private svc: AttendanceService) {}

  @Post('check-in')
  checkIn(@CurrentUser() user: AuthUser, @Body() dto: CheckInDto, @Req() req: Request) {
    return this.svc.checkIn(user, dto, req);
  }

  @Post('check-out')
  checkOut(@CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.svc.checkOut(user, req);
  }

  @Get('today')
  today(@CurrentUser() user: AuthUser) {
    return this.svc.today(user);
  }

  @Get('history')
  history(
    @CurrentUser() user: AuthUser,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.svc.history(user, from, to, employeeId);
  }

  @Get('team')
  team(@CurrentUser() user: AuthUser, @Query('date') date?: string) {
    if (!user.employeeId) return [];
    return this.svc.teamAttendance(user.employeeId, date || new Date().toISOString().slice(0, 10));
  }

  @Get('overview')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  overview(@Query('date') date?: string) {
    return this.svc.dayOverview(date || new Date().toISOString().slice(0, 10));
  }

  @Post('regularize')
  regularize(@CurrentUser() user: AuthUser, @Body() dto: RegularizeDto) {
    return this.svc.createRegularization(user, dto);
  }

  @Get('regularizations')
  regularizations(@CurrentUser() user: AuthUser, @Query('status') status?: string) {
    return this.svc.listRegularizations(user, status);
  }

  @Post('regularizations/:id/decision')
  decide(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: DecideDto,
  ) {
    return this.svc.decideRegularization(user, id, dto.decision, dto.comment);
  }

  @Post('override')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  override(@CurrentUser() user: AuthUser, @Body() dto: OverrideDto) {
    return this.svc.override(user, dto.employeeId, dto.date, dto.patch, dto.reason);
  }

  @Get('policy')
  policy() {
    return this.svc.getPolicy();
  }

  @Patch('policy')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  updatePolicy(@CurrentUser() user: AuthUser, @Body() patch: Record<string, any>) {
    return this.svc.updatePolicy(patch);
  }
}
