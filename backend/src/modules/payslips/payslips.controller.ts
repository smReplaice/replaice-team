import { Body, Controller, Get, Param, Post, Put, Query, UploadedFile, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PayslipsService } from './payslips.service';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

@ApiTags('payslips')
@ApiBearerAuth()
@Controller('payslips')
export class PayslipsController {
  constructor(private svc: PayslipsService) {}

  // ---------- employee portal ----------
  @Get('mine')
  myPayslips(@CurrentUser() user: AuthUser, @Query('year') year?: string) {
    return this.svc.myPayslips(user, { year: year ? Number(year) : undefined });
  }

  @Get('url/:id')
  url(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query('action') action?: string) {
    return this.svc.url(user, id, action === 'download' ? 'download' : 'preview');
  }

  // ---------- HR portal ----------
  @Get('access')
  @Roles('SUPER_ADMIN')
  listAccess(@CurrentUser() user: AuthUser) {
    return this.svc.listAccess(user);
  }

  @Put('access')
  @Roles('SUPER_ADMIN')
  saveAccess(@CurrentUser() user: AuthUser, @Body() dto: { employeeIds: string[] }) {
    return this.svc.saveAccess(user, dto.employeeIds);
  }

  @Get('dashboard')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  dashboard(@CurrentUser() user: AuthUser, @Query('year') year: number, @Query('month') month: number) {
    return this.svc.dashboard(user, Number(year), Number(month));
  }

  @Get('hr')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  listForHr(@CurrentUser() user: AuthUser, @Query() q: any) {
    return this.svc.listForHr(user, { year: Number(q.year), month: Number(q.month), search: q.search, departmentId: q.departmentId, employmentStatus: q.employmentStatus });
  }

  @Post('upload-preview')
  @UseInterceptors(FilesInterceptor('files', 60, { limits: { fileSize: 12 * 1024 * 1024 } }))
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  uploadPreview(
    @CurrentUser() user: AuthUser,
    @UploadedFiles() files: Express.Multer.File[],
    @Query('year') year: string,
    @Query('month') month: string,
  ) {
    const now = new Date();
    return this.svc.previewUpload(user, files, Number(year) || now.getFullYear(), Number(month) || now.getMonth() + 1);
  }

  @Post('upload-single')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 12 * 1024 * 1024 } }))
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  uploadSingle(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File,
    @Query('employeeId') employeeId: string,
    @Query('year') year: string,
    @Query('month') month: string,
  ) {
    return this.svc.uploadSingle(user, file, employeeId, Number(year), Number(month));
  }

  @Post('publish')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  publish(@CurrentUser() user: AuthUser, @Body() dto: { ids: string[] }) {
    return this.svc.publish(user, dto.ids);
  }

  @Post(':id/replace')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 12 * 1024 * 1024 } }))
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  replace(@CurrentUser() user: AuthUser, @Param('id') id: string, @UploadedFile() file: Express.Multer.File, @Body() dto: { justification: string }) {
    return this.svc.replace(user, id, file, dto?.justification);
  }

  @Post(':id/move-period')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  movePeriod(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { year: number; month: number; justification: string }) {
    return this.svc.movePeriod(user, id, Number(dto.year), Number(dto.month), dto.justification);
  }

  @Post(':id/unpublish')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  unpublish(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { reason: string }) {
    return this.svc.unpublish(user, id, dto?.reason);
  }

  @Get('history/:employeeId')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  history(@CurrentUser() user: AuthUser, @Param('employeeId') employeeId: string) {
    return this.svc.history(user, employeeId);
  }

  @Get('export')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  export(@CurrentUser() user: AuthUser, @Query('year') year: number, @Query('month') month: number) {
    return this.svc.exportStatus(user, Number(year), Number(month));
  }
}
