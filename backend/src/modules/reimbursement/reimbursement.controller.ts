import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ReimbursementService } from './reimbursement.service';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

class AttachmentDto {
  @IsString() storageKey: string;
  @IsString() fileName: string;
  @IsString() mimeType: string;
  @IsOptional() @Type(() => Number) @IsNumber() fileSize?: number;
}

class CreateClaimDto {
  @IsString() categoryId: string;
  @IsString() @MinLength(3) title: string;
  @IsOptional() @IsString() reason?: string;
  @IsString() expenseDate: string;
  @Type(() => Number) @IsNumber() @Min(0.01) claimedAmount: number;
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsString() vendorName?: string;
  @IsOptional() @IsString() invoiceNumber?: string;
  @IsOptional() @IsString() projectId?: string;
  @IsOptional() @IsString() paymentMethod?: string;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsArray() attachments?: AttachmentDto[];
  @IsOptional() @IsBoolean() submit?: boolean;
}

class ManagerDecisionDto {
  @IsBoolean() approve: boolean;
  @IsOptional() @IsBoolean() clarify?: boolean;
  @IsOptional() @IsString() comment?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0.01) approvedAmount?: number;
}

class FinanceDto {
  @IsIn(['schedule', 'paid', 'fail', 'unschedule']) action: 'schedule' | 'paid' | 'fail' | 'unschedule';
  @IsOptional() @IsString() paymentDate?: string;
  @IsOptional() @IsString() paymentReference?: string;
  @IsOptional() @IsString() scheduledDate?: string;
  @IsOptional() @IsString() failureReason?: string;
}

@ApiTags('reimbursements')
@ApiBearerAuth()
@Controller('reimbursements')
export class ReimbursementController {
  constructor(private svc: ReimbursementService) {}

  @Get('categories')
  categories() {
    return this.svc.listCategories();
  }

  @Post('categories')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  createCategory(@Body() dto: Record<string, any>) {
    return this.svc.createCategory(dto);
  }

  @Patch('categories/:id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  updateCategory(@Param('id') id: string, @Body() patch: Record<string, any>) {
    return this.svc.updateCategory(id, patch);
  }

  @Get('stats')
  stats(@CurrentUser() user: AuthUser) {
    return this.svc.stats(user);
  }

  @Get('claims')
  claims(
    @CurrentUser() user: AuthUser,
    @Query('scope') scope: any = 'mine',
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('categoryId') categoryId?: string,
  ) {
    return this.svc.listClaims(user, scope, { from, to, categoryId });
  }

  @Get('claims/:id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.getClaim(user, id);
  }

  @Post('claims')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateClaimDto) {
    return this.svc.createClaim(user, dto);
  }

  @Patch('claims/:id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: Record<string, any>) {
    return this.svc.updateClaim(user, id, dto);
  }

  @Post('claims/:id/submit')
  submit(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.submit(user, id);
  }

  @Post('claims/:id/manager-decision')
  managerDecision(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ManagerDecisionDto) {
    return this.svc.managerDecision(user, id, dto);
  }

  @Post('claims/:id/hr-decision')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  hrDecision(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ManagerDecisionDto) {
    return this.svc.hrDecision(user, id, dto);
  }

  @Post('claims/:id/finance')
  @Roles('FINANCE', 'SUPER_ADMIN')
  finance(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: FinanceDto) {
    return this.svc.financeAction(user, id, dto);
  }

  @Post('claims/:id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.cancel(user, id);
  }

  @Get('invoices/check')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  duplicate(
    @Query('vendorName') vendorName: string,
    @Query('invoiceNumber') invoiceNumber: string,
    @Query('excludeClaimId') excludeClaimId?: string,
  ) {
    return this.svc.duplicateCheck(vendorName, invoiceNumber, excludeClaimId);
  }
}
