import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsDateString, IsOptional, IsString, MinLength } from 'class-validator';
import { WfhService } from './wfh.service';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

class CreateWfhDto {
  @IsDateString() startDate: string;
  @IsDateString() endDate: string;
  @IsString() @MinLength(5) reason: string;
}

class DecideDto {
  @IsBoolean() approve: boolean;
  @IsOptional() @IsString() comment?: string;
  @IsOptional() @IsBoolean() override?: boolean;
}

@ApiTags('wfh')
@ApiBearerAuth()
@Controller('wfh')
export class WfhController {
  constructor(private svc: WfhService) {}

  @Get('policy')
  policy() {
    return this.svc.getPolicy();
  }

  @Patch('policy')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  updatePolicy(@CurrentUser() user: AuthUser, @Body() patch: Record<string, any>) {
    return this.svc.updatePolicy(patch);
  }

  @Get('summary')
  summary(@CurrentUser() user: AuthUser) {
    return this.svc.summary(user.employeeId);
  }

  @Get('requests')
  requests(@CurrentUser() user: AuthUser, @Query('scope') scope: 'mine' | 'team' | 'all' = 'mine') {
    return this.svc.listRequests(user, scope);
  }

  @Post('requests')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateWfhDto) {
    return this.svc.createRequest(user, dto);
  }

  @Post('requests/:id/decision')
  decide(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: DecideDto) {
    return this.svc.decide(user, id, dto.approve, dto.comment, dto.override);
  }

  @Post('requests/:id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.cancel(user, id);
  }
}
