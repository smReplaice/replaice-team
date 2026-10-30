import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Cron } from '@nestjs/schedule';
import { IsIn, IsOptional, IsString, MinLength } from 'class-validator';
import { HelpdeskService } from './helpdesk.service';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

class CreateTicketDto {
  @IsIn(['DOCUMENT_REQUEST', 'POLICY_QUERY', 'ATTENDANCE_ISSUE', 'LEAVE_CLARIFICATION', 'REIMBURSEMENT_QUERY', 'PAYROLL_QUERY', 'GENERAL'])
  category: string;
  @IsString() @MinLength(5) subject: string;
  @IsString() @MinLength(10) description: string;
  @IsOptional() @IsIn(['LOW', 'NORMAL', 'HIGH']) priority?: string;
  @IsOptional() attachments?: { storageKey: string; fileName: string }[];
}

class CommentDto {
  @IsString() @MinLength(1) body: string;
  @IsOptional() @IsIn([true]) internal?: boolean;
}

class HrUpdateDto {
  @IsOptional() @IsIn(['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']) status?: string;
  @IsOptional() @IsString() assigneeUserId?: string;
  @IsOptional() @IsIn(['LOW', 'NORMAL', 'HIGH']) priority?: string;
}

@ApiTags('helpdesk')
@ApiBearerAuth()
@Controller('helpdesk')
export class HelpdeskController {
  constructor(private svc: HelpdeskService) {}

  @Get('tickets')
  list(@CurrentUser() user: AuthUser) {
    return this.svc.list(user);
  }

  @Post('tickets')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateTicketDto) {
    return this.svc.create(user, dto);
  }

  @Get('tickets/:id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.get(user, id);
  }

  @Post('tickets/:id/comments')
  comment(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: CommentDto) {
    return this.svc.comment(user, id, dto.body, dto.internal);
  }

  @Patch('tickets/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: HrUpdateDto) {
    return this.svc.hrUpdate(user, id, dto);
  }
}
