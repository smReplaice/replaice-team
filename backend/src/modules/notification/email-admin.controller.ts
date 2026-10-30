import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString } from 'class-validator';
import { EmailTemplateService } from './email-template.service';
import { EmailQueueService } from './email-queue.service';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUser } from '../../common/constants';

class UpdateTemplateDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() subject?: string;
  @IsOptional() @IsString() html?: string;
  @IsOptional() isActive?: boolean;
}

class TestSendDto {
  @IsEmail() to: string;
  @IsOptional() vars?: Record<string, any>;
}

@ApiTags('admin-email')
@ApiBearerAuth()
@Controller('admin/email')
export class EmailAdminController {
  constructor(
    private templates: EmailTemplateService,
    private queue: EmailQueueService,
  ) {}

  @Get('templates')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  listTemplates() {
    return this.templates.list();
  }

  @Patch('templates/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  async updateTemplate(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateTemplateDto,
  ) {
    return this.templates.updateVersion(id, dto, user.userId).catch((e) => {
      throw e;
    });
  }

  @Post('templates/:id/test')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  async testTemplate(@Param('id') id: string, @Body() dto: TestSendDto) {
    // resolve the (possibly edited) template by id first
    const all = await this.templates.list();
    const tpl: any = (all as any[]).find((t: any) => String(t._id) === id);
    const key = tpl?.templateKey;
    if (!key) throw new Error('Template not found');
    return this.queue.sendTest(key, dto.to, dto.vars || {});
  }

  @Get('deliveries')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  deliveries(
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.queue.listDeliveries({ status, q, page: Number(page || 1), limit: Number(limit || 25) });
  }

  @Post('deliveries/:id/retry')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  retry(@Param('id') id: string) {
    return this.queue.manualRetry(id);
  }
}
