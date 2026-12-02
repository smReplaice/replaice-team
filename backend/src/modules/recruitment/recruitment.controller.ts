import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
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

  @Post('requisitions/generate-jd')
  generateJd(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.svc.generateJd(user, dto);
  }

  @Post('requisitions/extract-jd')
  @UseInterceptors(FilesInterceptor('file', 1, { limits: { fileSize: 10 * 1024 * 1024 } }))
  extractJd(@CurrentUser() user: AuthUser, @UploadedFiles() files: Express.Multer.File[]) {
    return this.svc.extractJdFile(user, files?.[0]);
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

  // ---------------- talent pool intelligence ----------------

  @Get('talent/dashboard')
  talentDashboard(@CurrentUser() user: AuthUser) {
    return this.svc.talentDashboard(user);
  }

  @Get('talent/candidates')
  searchCandidates(@CurrentUser() user: AuthUser, @Query() q: any) {
    return this.svc.searchCandidates(user, q);
  }

  @Post('talent/candidates/upload-resumes')
  @UseInterceptors(FilesInterceptor('files', 10, { limits: { fileSize: 10 * 1024 * 1024 } }))
  uploadResumes(@CurrentUser() user: AuthUser, @UploadedFiles() files: Express.Multer.File[]) {
    return this.svc.uploadResumes(user, files);
  }

  @Post('talent/search')
  aiSearch(@CurrentUser() user: AuthUser, @Body() dto: { query: string }) {
    return this.svc.aiSearch(user, dto.query);
  }

  @Post('talent/match-requisition')
  aiMatch(@CurrentUser() user: AuthUser, @Body() dto: { requisitionId: string }) {
    return this.svc.aiMatchRequisition(user, dto.requisitionId);
  }

  @Patch('candidates/:id')
  updateCandidate(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() patch: Record<string, any>) {
    return this.svc.updateCandidate(user, id, patch);
  }

  @Post('candidates/:id/note')
  addNote(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { text: string }) {
    return this.svc.addCandidateNote(user, id, dto.text);
  }

  @Post('candidates/:id/bookmark')
  toggleBookmark(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.toggleBookmark(user, id);
  }

  @Get('candidates/:id/resume-url')
  resumeUrl(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query('version') version?: string) {
    return this.svc.resumeUrl(user, id, version != null ? Number(version) : undefined);
  }

  @Get('talent/collections')
  listCollections(@CurrentUser() user: AuthUser) {
    return this.svc.listCollections(user);
  }

  @Post('talent/collections')
  saveCollection(@CurrentUser() user: AuthUser, @Body() dto: { id?: string; name: string; description?: string; candidateIds?: string[] }) {
    return this.svc.saveCollection(user, dto);
  }

  @Delete('talent/collections/:id')
  deleteCollection(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.deleteCollection(user, id);
  }

  @Post('talent/compare')
  compare(@CurrentUser() user: AuthUser, @Body() dto: { ids: string[] }) {
    return this.svc.compareCandidates(user, dto.ids);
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
  interviews(@CurrentUser() user: AuthUser, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.listInterviews(user, from, to);
  }

  @Get('interviews/schedulable')
  schedulable(@CurrentUser() user: AuthUser) {
    return this.svc.schedulableApplications(user);
  }

  @Patch('interviews/:id')
  updateInterview(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() patch: Record<string, any>) {
    return this.svc.updateInterview(user, id, patch);
  }

  @Post('interviews/:id/cancel')
  cancelInterview(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { reason?: string }) {
    return this.svc.cancelInterview(user, id, dto?.reason);
  }

  @Post('interviews/:id/resend-invite')
  resendInvite(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.resendInvitation(user, id);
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
