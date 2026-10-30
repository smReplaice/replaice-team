import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MinLength } from 'class-validator';
import { TEMPLATE_TYPES } from './document.schema';
import { DocumentsService } from './documents.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AuthUser } from '../../common/constants';

class CreateTemplateDto {
  @IsIn([...TEMPLATE_TYPES]) type: string;
  @IsString() name: string;
  @IsString() @MinLength(20) body: string;
  @IsOptional() @IsString() changelog?: string;
}

class UpdateTemplateDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() body?: string;
  @IsOptional() @IsString() changelog?: string;
  @IsOptional() @IsString() active?: boolean;
}

@ApiTags('documents')
@ApiBearerAuth()
@Controller('documents')
export class DocumentsController {
  constructor(private svc: DocumentsService) {}

  @Get('templates')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  templates() {
    return this.svc.listTemplates();
  }

  @Post('templates')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  createTemplate(@Body() dto: CreateTemplateDto) {
    return this.svc.createTemplate(dto);
  }

  @Patch('templates/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  updateTemplate(@Param('id') id: string, @Body() dto: UpdateTemplateDto) {
    return this.svc.updateTemplate(id, dto);
  }

  @Get('generated')
  generated(
    @CurrentUser() user: AuthUser,
    @Query('employeeId') employeeId?: string,
    @Query('caseId') caseId?: string,
  ) {
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    return this.svc.listGenerated({
      employeeId: isHR && employeeId ? employeeId : user.employeeId,
      caseId,
    });
  }
}
