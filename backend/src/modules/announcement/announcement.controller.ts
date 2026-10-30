import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsArray, IsIn, IsOptional, IsString, MinLength } from 'class-validator';
import { AnnouncementService } from './announcement.service';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

class CreateDto {
  @IsString() @MinLength(3) title: string;
  @IsString() @MinLength(5) body: string;
  @IsIn(['LOW', 'NORMAL', 'HIGH']) priority: string;
  @IsOptional() @IsArray() targetRoles?: string[];
  @IsOptional() @IsString() publishAt?: string;
  @IsOptional() @IsString() expiresAt?: string;
  @IsOptional() requireReadReceipt?: boolean;
  @IsOptional() @IsArray() attachments?: { storageKey: string; fileName: string }[];
}

@ApiTags('announcements')
@ApiBearerAuth()
@Controller('announcements')
export class AnnouncementController {
  constructor(private svc: AnnouncementService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.svc.listFor(user);
  }

  @Post()
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateDto) {
    return this.svc.create(user, {
      ...dto,
      publishAt: dto.publishAt ? new Date(dto.publishAt) : undefined,
      expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
    });
  }

  @Post(':id/read')
  read(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.markRead(user, id);
  }

  @Get(':id/receipts')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  receipts(@Param('id') id: string) {
    return this.svc.receipts(id);
  }
}
