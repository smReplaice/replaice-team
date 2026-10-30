import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ProbationService } from './probation.service';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

@ApiTags('probation')
@ApiBearerAuth()
@Controller('probation')
export class ProbationController {
  constructor(private svc: ProbationService) {}

  @Post('policies')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  createPolicy(@CurrentUser() user: AuthUser, @Body() dto: Record<string, any>) {
    return this.svc.createPolicy(user, dto);
  }

  @Get('policies')
  listPolicies() {
    return this.svc.listPolicies();
  }

  @Get('my')
  myProbation(@CurrentUser() user: AuthUser) {
    return this.svc.myProbation(user);
  }

  @Get('records')
  listRecords(@CurrentUser() user: AuthUser, @Query('status') status?: string) {
    return this.svc.listRecords(user, { status });
  }

  @Post('assign')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  assign(@CurrentUser() user: AuthUser, @Body() dto: { employeeId: string; policyId: string; overrideReason?: string }) {
    return this.svc.assignPolicy(user, dto.employeeId, dto.policyId, dto.overrideReason);
  }

  @Post('records/:employeeId/checkpoints/:index/complete')
  completeCheckpoint(
    @CurrentUser() user: AuthUser,
    @Param('employeeId') employeeId: string,
    @Param('index') index: number,
    @Body() dto: { rating?: number; comments?: string; recommendation?: string },
  ) {
    return this.svc.completeCheckpoint(user, employeeId, Number(index), dto);
  }

  @Post('records/:employeeId/decision')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  finalDecision(
    @CurrentUser() user: AuthUser,
    @Param('employeeId') employeeId: string,
    @Body() dto: { decision: string; reason: string; extensionMonths?: number },
  ) {
    return this.svc.finalDecision(user, employeeId, dto as any);
  }
}
