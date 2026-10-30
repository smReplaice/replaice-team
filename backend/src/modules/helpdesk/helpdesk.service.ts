import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { assertTransition } from '../../common/state-machine';
import { HelpdeskTicket, HelpdeskTicketDocument } from './helpdesk.schema';
import { AuthUser } from '../../common/constants';
import { EmployeesService } from '../employees/employees.service';
import { NotificationService } from '../notification/notification.service';
import { UsersService } from '../users/users.service';

@Injectable()
export class HelpdeskService {
  constructor(
    @InjectModel(HelpdeskTicket.name) private tickets: Model<HelpdeskTicketDocument>,
    private employees: EmployeesService,
    private notify: NotificationService,
    private users: UsersService,
  ) {}

  async create(user: AuthUser, dto: Partial<HelpdeskTicket>) {
    if (!user.employeeId) throw new ForbiddenException('No employee profile');
    const count = await this.tickets.countDocuments();
    const ticket = await this.tickets.create({
      ...dto,
      employeeId: user.employeeId,
      ticketNumber: `TK-${String(count + 1).padStart(4, '0')}`,
      status: 'OPEN',
    });
    const hrIds = await this.users.findIdsByRoles(['HR_ADMIN', 'SUPER_ADMIN']);
    await this.notify.pushMany(hrIds, `New HR ticket ${ticket.ticketNumber}`, dto.subject || '', 'INFO', '/helpdesk');
    return ticket;
  }

  async list(user: AuthUser) {
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    const q: any = isHR ? {} : { employeeId: user.employeeId };
    const rows = await this.tickets.find(q).sort({ createdAt: -1 }).limit(200).lean();
    const emps = await this.employees.findByIds([...new Set(rows.map((r: any) => String(r.employeeId)))]);
    const now = Date.now();
    return rows.map((r: any) => {
      const ageHours = (now - new Date(r.createdAt).getTime()) / 3600000;
      return {
        ...r,
        id: String(r._id),
        employeeName: emps.find((e: any) => String(e._id) === String(r.employeeId))?.fullName,
        slaBreached: ['OPEN', 'ASSIGNED', 'IN_PROGRESS'].includes(r.status) && ageHours > r.slaHours,
      };
    });
  }

  async get(user: AuthUser, id: string) {
    const ticket = await this.tickets.findById(id);
    if (!ticket) throw new NotFoundException('Ticket not found');
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHR && String(ticket.employeeId) !== user.employeeId) throw new ForbiddenException();
    return ticket;
  }

  async comment(user: AuthUser, id: string, body: string, internal = false) {
    const ticket = await this.tickets.findById(id);
    if (!ticket) throw new NotFoundException('Ticket not found');
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHR && internal) throw new ForbiddenException('Internal notes are HR-only');
    if (!isHR && String(ticket.employeeId) !== user.employeeId) throw new ForbiddenException();
    ticket.comments.push({ byUserId: user.userId, body, internal, at: new Date() });
    if (ticket.status === 'RESOLVED') {
      assertTransition('ticket', ticket.status, 'IN_PROGRESS');
      ticket.status = 'IN_PROGRESS'; // reopened by comment
    }
    await ticket.save();
    if (isHR) {
      const employee = await this.employees.findById(ticket.employeeId);
      if (employee?.userId) {
        await this.notify.push(employee.userId, `Update on ticket ${ticket.ticketNumber}`, body.slice(0, 120), 'INFO', '/helpdesk');
      }
    }
    return ticket;
  }

  async hrUpdate(
    user: AuthUser,
    id: string,
    dto: { status?: string; assigneeUserId?: string; priority?: string },
  ) {
    const isHR = user.roles.includes('HR_ADMIN') || user.roles.includes('SUPER_ADMIN');
    if (!isHR) throw new ForbiddenException('HR only');
    const ticket = await this.tickets.findById(id);
    if (!ticket) throw new NotFoundException('Ticket not found');
    if (dto.status) {
      if (dto.status !== ticket.status) {
        assertTransition('ticket', ticket.status, dto.status);
        ticket.status = dto.status;
        if (dto.status === 'RESOLVED') ticket.resolvedAt = new Date();
        if (dto.status === 'CLOSED') ticket.closedAt = new Date();
      }
    }
    if (dto.assigneeUserId) {
      ticket.assigneeUserId = dto.assigneeUserId;
      if (ticket.status === 'OPEN') {
        assertTransition('ticket', ticket.status, 'ASSIGNED');
        ticket.status = 'ASSIGNED';
      }
      await this.notify.push(dto.assigneeUserId, `Ticket ${ticket.ticketNumber} assigned to you`, ticket.subject, 'INFO', '/helpdesk');
    }
    if (dto.priority) ticket.priority = dto.priority;
    await ticket.save();
    return ticket;
  }

  /** Cron every hour: escalate SLA-breached tickets to HR. Idempotent by escalatedAt flag. */
  async escalateSlaBreached() {
    const cutoff = new Date(Date.now() - 48 * 3600000);
    const breached = await this.tickets.find({
      status: { $in: ['OPEN', 'ASSIGNED'] },
      escalatedAt: { $exists: false },
      createdAt: { $lt: cutoff },
    });
    for (const t of breached) {
      t.escalatedAt = new Date();
      t.priority = 'HIGH';
      await t.save();
      const hrIds = await this.users.findIdsByRoles(['HR_ADMIN', 'SUPER_ADMIN']);
      await this.notify.pushMany(hrIds, `⚠️ SLA breached: ${t.ticketNumber}`, t.subject, 'WARNING', '/helpdesk');
    }
    return { escalated: breached.length };
  }
}
