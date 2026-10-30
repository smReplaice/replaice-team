import { Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MinLength } from 'class-validator';
import { VibesRecognitionService } from './vibes-recognition.service';
import { VibesLeaderboardService } from './vibes-leaderboard.service';
import { VibesBadgeService } from './vibes-badge.service';
import { VibesChallengeService } from './vibes-challenge.service';
import { VibesAiService } from './vibes-ai.service';
import { DailyGreetingService } from './daily-greeting.service';
import { DailyMotivationService } from './daily-motivation.service';
import { GreetingContextService } from './greeting-context.service';
import { CARD_THEMES } from './team-vibes.schema';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

class CreateCardDto {
  @IsString() recipientId: string;
  @IsIn(['THANK_YOU', 'GOOD_JOB']) type: string;
  @IsIn([...CARD_THEMES]) theme: string;
  @IsOptional() @IsString() category?: string;
  @IsString() @MinLength(10) message: string;
}

class ReactDto {
  @IsString() emoji: string;
}

class CommentDto {
  @IsString() @MinLength(1) body: string;
}

class EditCardDto {
  @IsString() @MinLength(10) message: string;
}

class ModerateDto {
  @IsIn(['MODERATED', 'PUBLISHED', 'REJECTED']) decision: string;
  @IsString() @MinLength(5) reason: string;
}

class PolicyDto {
  weights: Record<string, number>;
}

class ChallengeDto {
  @IsString() title: string;
  @IsString() description: string;
  @IsString() startDate: string;
  @IsString() endDate: string;
  @IsOptional() @IsString() criteria?: string;
  @IsOptional() points?: number;
}

@ApiTags('team-vibes')
@ApiBearerAuth()
@Controller('team-vibes')
export class TeamVibesController {
  constructor(
    private recognition: VibesRecognitionService,
    private lb: VibesLeaderboardService,
    private badgesSvc: VibesBadgeService,
    private challengesSvc: VibesChallengeService,
    private ai: VibesAiService,
    private greetings: DailyGreetingService,
    private motivation: DailyMotivationService,
    private greetingCtx: GreetingContextService,
  ) {}

  @Get('daily-motivation')
  dailyMotivation() {
    return this.motivation.getToday();
  }

  @Get('daily-greeting')
  dailyGreeting(@CurrentUser() user: AuthUser) {
    return this.greetings.getToday(user.employeeId || 'none');
  }

  @Get('greeting-history')
  greetingHistory(@CurrentUser() user: AuthUser) {
    return this.greetings.history(user.employeeId || 'none');
  }

  @Get('celebration-preferences')
  celebrationPreferences(@CurrentUser() user: AuthUser) {
    return this.greetingCtx.getPreferences(user.employeeId || 'none');
  }

  @Patch('celebration-preferences')
  updateCelebrationPreferences(@CurrentUser() user: AuthUser, @Body() dto: Record<string, any>) {
    return this.greetingCtx.updatePreferences(user.employeeId || 'none', dto);
  }

  @Get('feed')
  feed(
    @CurrentUser() user: AuthUser,
    @Query('tab') tab: string = 'ALL',
    @Query('limit') limit?: string,
    @Query('category') category?: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.recognition.feed(user, tab, Number(limit || 10), category, cursor);
  }

  @Get('posts/:id')
  async post(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const post = await this.recognition.getPost(id);
    if (!post) throw new NotFoundException('Post not found or not visible');
    return post;
  }

  @Post('cards')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateCardDto) {
    return this.recognition.createCard(user, dto as any);
  }

  @Post('cards/:id/react')
  react(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ReactDto) {
    return this.recognition.react(user, id, dto.emoji);
  }

  @Post('cards/:id/comments')
  comment(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: CommentDto) {
    return this.recognition.comment(user, id, dto.body);
  }

  @Patch('cards/:id/comments/:index')
  editComment(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('index') index: string, @Body() dto: CommentDto) {
    return this.recognition.editComment(user, id, Number(index), dto.body);
  }

  @Delete('cards/:id/comments/:index')
  hideComment(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('index') index: string) {
    return this.recognition.hideComment(user, id, Number(index));
  }

  @Patch('cards/:id')
  edit(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: EditCardDto) {
    return this.recognition.editCard(user, id, dto.message);
  }

  @Post('cards/:id/moderate')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  moderate(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ModerateDto) {
    return this.recognition.moderate(user, id, dto.decision as any, dto.reason);
  }

  @Get('leaderboard')
  leaderboard(
    @CurrentUser() user: AuthUser,
    @Query('period') period: 'month' | 'quarter' | 'year' = 'month',
  ) {
    const type = period.toUpperCase() as 'MONTH' | 'QUARTER' | 'YEAR';
    return this.lb.getLeaderboard(type, user.employeeId || undefined, user.roles);
  }

  @Get('leaderboard/history')
  history() {
    return this.lb.history();
  }

  @Get('recognition-profile/:employeeId')
  profile(@Param('employeeId') employeeId: string) {
    return this.recognition.profile(employeeId);
  }

  @Get('badges')
  allBadges() {
    return this.badgesSvc.list();
  }

  @Get('my-badges')
  myBadges(@CurrentUser() user: AuthUser) {
    return this.badgesSvc.forEmployee(user.employeeId || 'none');
  }

  @Get('challenges')
  challenges() {
    return this.challengesSvc.listActive();
  }

  @Post('challenges/:id/participate')
  participate(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.challengesSvc.participate(user, id);
  }

  @Get('ai/suggest')
  suggest(@Query('recipientName') recipientName = 'your teammate', @Query('theme') theme = 'BIG_THANKS', @Query('note') note?: string) {
    return this.ai.suggestMessage({ recipientName, theme, note });
  }

  // ---------- HR administration ----------
  @Post('admin/scoring-policy')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  policy(@CurrentUser() user: AuthUser, @Body() dto: PolicyDto) {
    return this.recognition.updatePolicy(dto.weights, user);
  }

  @Post('admin/challenges')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  createChallenge(@CurrentUser() user: AuthUser, @Body() dto: ChallengeDto) {
    return this.challengesSvc.create(user, dto as any);
  }

  @Get('admin/challenges')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  allChallenges() {
    return this.challengesSvc.listAll();
  }

  @Post('admin/participations/:id/verify')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  verify(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body('approve') approve: boolean) {
    return this.challengesSvc.verify(user, id, approve);
  }
}
