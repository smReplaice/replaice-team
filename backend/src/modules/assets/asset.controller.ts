import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AssetService } from './asset.service';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

@ApiTags('assets')
@ApiBearerAuth()
@Controller('assets')
export class AssetController {
  constructor(private svc: AssetService) {}

  @Post()
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'MANAGER')
  create(@CurrentUser() user: AuthUser, @Body() dto: Record<string, any>) {
    return this.svc.create(user, dto);
  }

  @Get()
  list(@Query('type') type?: string, @Query('status') status?: string, @Query('assignedTo') assignedTo?: string) {
    return this.svc.list({ type, status, assignedTo });
  }

  @Get('dashboard')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'MANAGER')
  dashboard() {
    return this.svc.dashboardStats();
  }

  @Get('my')
  myAssets(@CurrentUser() user: AuthUser) {
    return this.svc.myAssets(user);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.svc.get(id);
  }

  @Patch(':id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'MANAGER')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() patch: Record<string, any>) {
    return this.svc.update(user, id, patch);
  }

  @Post(':id/assign')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'MANAGER')
  assign(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { employeeId: string; notes?: string }) {
    return this.svc.assign(user, id, dto);
  }

  @Post(':id/return')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'MANAGER')
  returnAsset(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { condition?: string; notes?: string }) {
    return this.svc.returnAsset(user, id, dto);
  }

  @Post(':id/acknowledge')
  acknowledge(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { signatureName: string }) {
    return this.svc.acknowledge(user, id, dto.signatureName);
  }
}
