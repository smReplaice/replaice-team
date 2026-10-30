import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RecruitmentService } from './recruitment.service';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@ApiTags('recruitment')
@ApiBearerAuth()
@Controller('recruitment')
export class RecruitmentController {
  constructor(private svc: RecruitmentService) {}

  @Get('dashboard')
  dashboard(@CurrentUser() user: AuthUser) {
    return this.svc.dashboard(user);
  }

  // requisitions
  @Post('requisitions')
  create(@CurrentUser() user: AuthUser, @Body() dto: Record<string, any>) {
    return this.svc.createRequisition(user, dto);
  }

  @Get('requisitions')
  list(@CurrentUser() user: AuthUser, @Query('status') status?: string) {
    return this.svc.listRequisitions(user, status);
  }

  @Get('requisitions/:id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.getRequisition(user, id);
  }

  @Post('requisitions/:id/transition')
  transition(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: { action: string; comment?: string },
  ) {
    return this.svc.transitionRequisition(user, id, dto.action, dto.comment);
  }

  @Post('requisitions/:id/recruiter')
  assignRecruiter(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: { recruiterEmployeeId: string },
  ) {
    return this.svc.assignRecruiter(user, id, dto.recruiterEmployeeId);
  }

  // candidates
  @Post('candidates')
  createCandidate(@CurrentUser() user: AuthUser, @Body() dto: Record<string, any>) {
    return this.svc.createCandidate(user, dto);
  }

  @Get('candidates')
  listCandidates(@CurrentUser() user: AuthUser, @Query('q') q?: string, @Query('skill') skill?: string) {
    return this.svc.listCandidates(user, q, skill);
  }

  @Get('candidates/:id')
  getCandidate(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.getCandidate(user, id);
  }

  @Post('candidates/:id/resume')
  attachResume(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: { fileName: string; storageKey: string },
  ) {
    return this.svc.attachResume(user, id, dto);
  }

  // applications / pipeline
  @Post('requisitions/:id/applications')
  addApplication(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { candidateId: string }) {
    return this.svc.addApplication(user, id, dto.candidateId);
  }

  @Get('requisitions/:id/pipeline')
  pipeline(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.pipeline(user, id);
  }

  @Post('applications/:id/stage')
  moveStage(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { stage: string; note?: string }) {
    return this.svc.moveStage(user, id, dto.stage, dto.note);
  }

  // interviews
  @Post('interviews')
  schedule(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.svc.scheduleInterview(user, dto);
  }

  @Get('interviews')
  interviews(@CurrentUser() user: AuthUser) {
    return this.svc.listInterviews(user);
  }

  @Post('interviews/:id/feedback')
  feedback(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: Record<string, any>) {
    return this.svc.submitFeedback(user, id, dto);
  }

  @Post('interviews/:id/decision')
  decide(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { decision: string; reason?: string }) {
    return this.svc.decide(user, id, dto.decision, dto.reason);
  }

  // offers + conversion
  @Post('offers')
  createOffer(@CurrentUser() user: AuthUser, @Body() dto: Record<string, any>) {
    return this.svc.createOffer(user, dto.applicationId, dto);
  }

  @Post('offers/:id/action')
  offerAction(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { action: string; comment?: string }) {
    return this.svc.offerAction(user, id, dto.action, dto.comment);
  }

  @Post('applications/:id/convert-to-employee')
  convert(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { joiningDate: string; locationId: string; probationMonths?: number }) {
    return this.svc.convertToEmployee(user, id, dto);
  }
}
