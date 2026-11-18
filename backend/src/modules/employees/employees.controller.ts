import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsDateString, IsIn, IsObject, IsOptional, IsString, MinLength } from 'class-validator';
import { EmployeesService, HR_PROTECTED, SELF_EDITABLE } from './employees.service';
import { AuthUser } from '../../common/constants';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { EmailQueueService } from '../notification/email-queue.service';
import { AuditService } from '../audit/audit.service';
import { UsersService } from '../users/users.service';
import { randomToken } from '../users/users.service';

class UpdateEmployeeDto {
  @IsOptional() @IsObject() patch: Record<string, any>;
}

class ProfileChangeDto {
  @IsObject() fields: Record<string, any>;
  @IsString() @MinLength(5) reason: string;
}

class DecideChangeDto {
  @IsBoolean() approve: boolean;
  @IsOptional() @IsString() comment?: string;
}

class ManagerDto {
  @IsString() managerId: string;
}

class StatusTransitionDto {
  @IsIn(['PROBATION', 'CONFIRMED', 'NOTICE_PERIOD', 'EXITED'])
  status!: 'PROBATION' | 'CONFIRMED' | 'NOTICE_PERIOD' | 'EXITED';

  @IsString()
  @MinLength(5)
  reason!: string;

  @IsDateString()
  effectiveDate!: string;
}

@ApiTags('employees')
@ApiBearerAuth()
@Controller('employees')
export class EmployeesController {
  constructor(
    private employees: EmployeesService,
    private queue: EmailQueueService,
    private users: UsersService,
    private audit: AuditService,
  ) {}

  /**
   * Directory listing. Full records for HR/Super Admin; everyone else gets a
   * minimal people-picker projection (no emails, contacts or hierarchy) —
   * enough for recognition recipients and the manager team view.
   */
  @Get()
  async list(
    @CurrentUser() user: AuthUser,
    @Query('q') q?: string,
    @Query('departmentId') departmentId?: string,
    @Query('status') status?: string,
    @Query('managerId') managerId?: string,
  ) {
    const filter: any = {};
    if (q) filter.fullName = { $regex: q, $options: 'i' };
    if (departmentId) filter.departmentId = departmentId;
    if (status) filter.status = status;
    if (managerId) filter.managerId = managerId;
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    const rows = await this.employees.list(filter);
    if (isHR) return rows.map((r) => this.employees.serialize(r, user));
    return rows.map((r: any) => ({
      id: String(r._id),
      fullName: r.fullName,
      designation: r.designation,
      departmentId: r.departmentId,
      employeeCode: r.employeeCode,
      status: r.status,
    }));
  }

  @Get('org/chart')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  orgChart() {
    return this.employees.orgGraph();
  }

  @Get('team/:managerId')
  async team(@CurrentUser() user: AuthUser, @Param('managerId') managerId: string) {
    if (
      managerId !== user.employeeId &&
      !user.roles.includes('HR_ADMIN') &&
      !user.roles.includes('SUPER_ADMIN')
    ) {
      throw new BadRequestException('You can only view your own team');
    }
    return this.employees.directReports(managerId);
  }

  @Get(':id')
  async findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.employees.assertCanView(user, id);
    const emp = await this.employees.findById(id);
    return this.employees.serialize(emp, user);
  }

  /** Self-service edit — limited fields. */
  @Patch(':id')
  async update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateEmployeeDto) {
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (isHR) return this.employees.serialize(await this.employees.update(id, dto.patch), user);
    if (user.employeeId !== id) throw new BadRequestException('You can only edit your own profile');
    const keys = Object.keys(dto.patch || {});
    const illegal = keys.filter((k) => !SELF_EDITABLE.includes(k));
    if (illegal.length) {
      throw new BadRequestException(
        `These fields need HR approval via a profile change request: ${illegal.join(', ')}`,
      );
    }
    return this.employees.serialize(await this.employees.update(id, dto.patch), user);
  }

  /** HR-only edit of protected fields (direct). */
  @Post(':id/hr-update')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  async hrUpdate(@Param('id') id: string, @Body() dto: UpdateEmployeeDto) {
    const keys = Object.keys(dto.patch || {});
    const illegal = keys.filter((k) => !HR_PROTECTED.includes(k) && !SELF_EDITABLE.includes(k));
    if (illegal.length) throw new BadRequestException(`Unknown fields: ${illegal.join(', ')}`);
    return this.employees.update(id, dto.patch);
  }

  @Post(':id/profile-change')
  requestChange(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ProfileChangeDto) {
    if (user.employeeId !== id) throw new BadRequestException('Only your own profile');
    return this.employees.requestProfileChange(id, dto.fields, dto.reason);
  }

  @Post('profile-changes/:employeeId/:requestId/decision')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  decideChange(
    @CurrentUser() user: AuthUser,
    @Param('employeeId') employeeId: string,
    @Param('requestId') requestId: string,
    @Body() dto: DecideChangeDto,
  ) {
    return this.employees.decideProfileChange(
      employeeId,
      requestId,
      dto.approve,
      user.userId,
      dto.comment,
    );
  }

  /**
   * Employment status change — validated lifecycle transitions only, with
   * mandatory reason + effective date and an immutable audit event. A status
   * change is a workflow, not a dropdown.
   */
  @Post(':id/status-transition')
  @Roles('HR_ADMIN', 'SUPER_ADMIN', 'LEADERSHIP')
  async statusTransition(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: StatusTransitionDto,
  ) {
    const allowed: Record<string, string[]> = {
      PROBATION: ['CONFIRMED', 'NOTICE_PERIOD'],
      CONFIRMED: ['NOTICE_PERIOD', 'EXITED'],
      NOTICE_PERIOD: ['EXITED', 'CONFIRMED'],
      PROBATION_FROM_CONFIRMED: [],
    };
    const emp: any = await this.employees.findById(id);
    if (dto.status === 'EXITED' && emp.status !== 'NOTICE_PERIOD') {
      throw new BadRequestException('Separation must go through the offboarding workflow (resignation → notice → exit)');
    }
    if (!(allowed[emp.status] || []).includes(dto.status)) {
      throw new BadRequestException(`Invalid transition ${emp.status} → ${dto.status}`);
    }
    if (!dto.reason || dto.reason.trim().length < 5) {
      throw new BadRequestException('A reason (min 5 chars) is required');
    }
    const patch: any = { status: dto.status };
    if (dto.status === 'CONFIRMED') patch.confirmationDate = dto.effectiveDate;
    await this.employees.update(id, patch);
    await this.audit.log({
      actorId: user.userId,
      action: 'EMPLOYEE.EMPLOYMENT_STATUS_CHANGED',
      entity: 'employees',
      entityId: id,
      before: { status: emp.status },
      after: { status: dto.status, reason: dto.reason, effectiveDate: dto.effectiveDate },
    });
    return { success: true, from: emp.status, to: dto.status };
  }

  /**
   * Admin console: bulk-send invitations to ALL INVITED employees.
   * Skips admins and already-active accounts. Returns per-employee results.
   */
  @Post('invite-all')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  async inviteAll(@CurrentUser() user: AuthUser) {
    const emps = await this.employees.list({ status: { $ne: 'EXITED' } });
    const results: { email: string; success: boolean; error?: string; link?: string }[] = [];
    for (const emp of emps as any[]) {
      if (!emp.userId) continue;
      const account: any = await this.users.findById(emp.userId);
      if (!account || account.status === 'ACTIVE') continue;
      try {
        const activationToken = account.activationToken || randomToken();
        await this.users.update(String(account._id), { activationToken, refreshTokenHash: '' });
        const appUrl = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
        const activationLink = `${appUrl}/activate?token=${activationToken}`;
        await this.queue.emit('employee.invited:' + String(emp._id), String(emp._id) + ':bulk', [
          {
            kind: 'email',
            templateKey: 'employee_invitation',
            to: [{ email: emp.officialEmail || emp.personalEmail || account.email, userId: String(account._id) }],
            vars: { employeeName: emp.fullName, activationUrl: activationLink },
            relatedEntityType: 'employee',
            relatedEntityId: String(emp._id),
            category: 'SECURITY',
          },
        ]);
        results.push({ email: emp.officialEmail || account.email, success: true, link: activationLink });
      } catch (e: any) {
        results.push({ email: emp.officialEmail || account.email, success: false, error: e?.message });
      }
    }
    return { invited: results.filter((r) => r.success).length, total: results.length, results };
  }

  /**
   * Admin console: send (or re-send) the activation invitation for an employee.
   * Generates a fresh single-use token, emails the activation link via Beacon,
   * and returns the link so the admin can also share it manually.
   */
  @Post(':id/invite')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  async invite(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const emp: any = await this.employees.findById(id);
    if (emp.status === 'EXITED') throw new BadRequestException('Exited employees cannot be invited');
    if (!emp.userId) throw new BadRequestException('No portal account for this employee');
    const account: any = await this.users.findById(emp.userId);
    if (!account) throw new NotFoundException('Portal account not found');
    if (account.status === 'ACTIVE') throw new BadRequestException('This employee already has active access');

    const activationToken = account.activationToken || randomToken();
    await this.users.update(String(account._id), { activationToken, refreshTokenHash: '' });
    const appUrl = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
    const activationLink = `${appUrl}/activate?token=${activationToken}`;

    await this.queue.emit('employee.invited', String(emp._id), [
      {
        kind: 'email',
        templateKey: 'employee_invitation',
        to: [{ email: emp.officialEmail || emp.personalEmail || account.email, userId: String(account._id) }],
        cc: [emp.personalEmail || ''].filter(Boolean),
        vars: { employeeName: emp.fullName, activationUrl: activationLink },
        relatedEntityType: 'employee',
        relatedEntityId: String(emp._id),
        category: 'SECURITY',
      },
    ]);
    return { sent: true, activationLink, emailedTo: emp.officialEmail || account.email };
  }

  @Post(':id/manager')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  async assignManager(@Param('id') id: string, @Body() dto: ManagerDto) {
    await this.employees.assertNoCycle(id, dto.managerId);
    return this.employees.update(id, { managerId: dto.managerId });
  }

  @Post(':id/activate-snapshot')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  async snapshot(@Param('id') id: string) {
    const emp = await this.employees.findById(id);
    if (!emp) throw new NotFoundException('Employee not found');
    return { id: String(emp._id), status: emp.status, employeeCode: emp.employeeCode };
  }
}
