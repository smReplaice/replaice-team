import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsArray, IsOptional, IsString } from 'class-validator';
import { PolicyService } from './policy.service';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

class CreatePolicyDto {
  @IsString() title: string;
  @IsString() category: string;
  @IsString() effectiveDate: string;
  @IsString() storageKey: string;
  @IsOptional() @IsString() summary?: string;
  @IsOptional() requiresAcknowledgement?: boolean;
  @IsOptional() @IsArray() targetRoles?: string[];
}

@ApiTags('policies')
@ApiBearerAuth()
@Controller('policies')
export class PolicyController {
  constructor(private svc: PolicyService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.svc.listFor(user);
  }

  @Post()
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  create(@Body() dto: CreatePolicyDto) {
    return this.svc.create(dto);
  }

  @Post(':id/new-version')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  newVersion(@Param('id') id: string, @Body() patch: Record<string, any>) {
    return this.svc.newVersion(id, patch);
  }

  @Post(':id/archive')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  archive(@Param('id') id: string) {
    return this.svc.archive(id);
  }

  @Post(':id/acknowledge')
  acknowledge(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.acknowledge(user, id);
  }

  @Get('acknowledgements')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  acknowledgements(@Query('policyId') policyId?: string) {
    return this.svc.acknowledgementReport(policyId);
  }
}
