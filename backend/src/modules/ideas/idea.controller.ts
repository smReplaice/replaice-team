import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IdeaService } from './idea.service';
import { Idea, IdeaSchema } from './idea.schema';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

@ApiTags('ideas')
@ApiBearerAuth()
@Controller('ideas')
export class IdeaController {
  constructor(
    private svc: IdeaService,
    @InjectModel(Idea.name) private ideasModel: Model<any>,
  ) {}

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: Record<string, any>) {
    return this.svc.create(user, dto, dto.submit !== false);
  }

  @Get('my')
  my(@CurrentUser() user: AuthUser, @Query('status') status?: string) {
    return this.svc.list(user, { status, mine: true });
  }

  @Get('stats')
  stats(@CurrentUser() user: AuthUser) {
    return this.svc.dashboardStats(user);
  }

  @Get('leaderboard')
  leaderboard(@Query('period') period?: 'month' | 'quarter' | 'year') {
    return this.svc.leaderboard(period || 'quarter');
  }

  @Get('awards/winners')
  winners(@Query('year') year?: string, @Query('quarter') quarter?: string) {
    return this.svc.quarterlyWinners(year ? Number(year) : undefined, quarter ? Number(quarter) : undefined);
  }

  @Get('awards/eligible')
  @Roles('MANAGER', 'HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  eligible(@Query('year') year: string, @Query('quarter') quarter: string) {
    return this.svc.eligibleForAwards(Number(year), Number(quarter));
  }

  @Post('awards/publish')
  @Roles('SUPER_ADMIN', 'LEADERSHIP')
  publish(@CurrentUser() user: AuthUser, @Body() dto: { year: number; quarter: number; selections: [{ rank: number; ideaId: string }] }) {
    return this.svc.publishWinners(user, dto.year, dto.quarter, dto.selections);
  }

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('category') category?: string,
    @Query('mine') mine?: string,
  ) {
    return this.svc.list(user, { status, category, mine: mine === 'true' });
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.get(user, id);
  }

  @Post(':id/update')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: Record<string, any>) {
    return this.svc.update(user, id, dto);
  }

  @Post(':id/attachments')
  async attach(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: { storageKey: string; fileName: string; mimeType: string },
  ) {
    const idea = await this.ideasModel.findById(id).catch(() => null);
    if (!idea) throw new NotFoundException('Idea not found');
    if (String(idea.employeeId) !== user.employeeId && !user.roles.some((r) => ['MANAGER','HR_ADMIN','SUPER_ADMIN','LEADERSHIP'].includes(r))) {
      throw new ForbiddenException('Not your idea');
    }
    if (!['application/pdf'].includes(dto.mimeType)) {
      throw new BadRequestException('Only PDF attachments are supported');
    }
    idea.attachments.push({
      storageKey: dto.storageKey,
      fileName: dto.fileName,
      mimeType: dto.mimeType,
      uploadedAt: new Date(),
    });
    await idea.save();
    return idea;
  }

  @Post(':id/resubmit')
  resubmit(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.resubmit(user, id);
  }

  @Post(':id/transition')
  @Roles('MANAGER', 'HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  transition(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { action: string; comment?: string }) {
    return this.svc.transition(user, id, dto.action, dto.comment);
  }

  @Post(':id/feedback')
  @Roles('MANAGER', 'HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  feedback(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { comment: string }) {
    return this.svc.addFeedback(user, id, dto.comment);
  }

  @Post(':id/rate')
  @Roles('MANAGER', 'HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  rate(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: Record<string, number>) {
    return this.svc.rate(user, id, dto as any);
  }

  @Post(':id/plan')
  @Roles('MANAGER', 'HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  setPlan(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: Record<string, any>) {
    return this.svc.setPlan(user, id, dto as any);
  }
}
