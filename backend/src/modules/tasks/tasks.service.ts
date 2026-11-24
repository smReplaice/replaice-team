import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthUser, Role } from '../../common/constants';
import { Employee, EmployeeDocument } from '../employees/employee.schema';
import { EmailQueueService } from '../notification/email-queue.service';
import {
  DailyTask,
  DailyTaskDocument,
  TaskEodUpdate,
  TaskEodUpdateDocument,
  TaskPermissionConfig,
  TaskPermissionConfigDocument,
} from './tasks.schema';
import {
  ALL_TASK_PERMISSIONS,
  DEFAULT_ROLE_TASK_PERMISSIONS,
  TaskPermission,
} from './tasks.permissions';

export interface EffectiveTaskPermissions {
  permissions: string[];
  assignScope: 'NONE' | 'REPORTS' | 'ALL';
}

const IST = 'Asia/Kolkata';
const istToday = () => new Date().toLocaleDateString('en-CA', { timeZone: IST });
const addDays = (ymd: string, n: number) => {
  const d = new Date(ymd + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

@Injectable()
export class TasksService implements OnModuleInit {
  private readonly logger = new Logger(TasksService.name);

  constructor(
    @InjectModel(DailyTask.name) private tasks: Model<DailyTaskDocument>,
    @InjectModel(TaskEodUpdate.name) private eod: Model<TaskEodUpdateDocument>,
    @InjectModel(TaskPermissionConfig.name) private perms: Model<TaskPermissionConfigDocument>,
    @InjectModel(Employee.name) private employees: Model<EmployeeDocument>,
    private queue: EmailQueueService,
  ) {}

  /** Seed ROLE default rows once (idempotent) — per-person grants are DB data, never code. */
  async onModuleInit() {
    for (const [role, cfg] of Object.entries(DEFAULT_ROLE_TASK_PERMISSIONS)) {
      await this.perms
        .updateOne({ kind: 'ROLE', role }, { $setOnInsert: { permissions: cfg.permissions, assignScope: cfg.assignScope } }, { upsert: true })
        .catch((e) => this.logger.warn(`task-permission seed ${role}: ${e.message}`));
    }
  }

  // ---------- permissions ----------

  async effectivePermissions(user: AuthUser): Promise<EffectiveTaskPermissions> {
    if (user.roles.includes('SUPER_ADMIN')) return { permissions: [...ALL_TASK_PERMISSIONS], assignScope: 'ALL' };
    const [roleRows, userRows] = await Promise.all([
      this.perms.find({ kind: 'ROLE', role: { $in: user.roles } }).lean(),
      this.perms.find({ kind: 'USER', userId: user.userId }).lean(),
    ]);
    const set = new Set<string>();
    let scope: 'NONE' | 'REPORTS' | 'ALL' = 'NONE';
    for (const r of roleRows) for (const p of r.permissions || []) set.add(p);
    for (const r of userRows) {
      for (const p of r.permissions || []) set.add(p);
      for (const p of r.revoked || []) set.delete(p);
      if ((r.assignScope as any) === 'ALL') scope = 'ALL';
      else if ((r.assignScope as any) === 'REPORTS' && scope === 'NONE') scope = 'REPORTS';
    }
    for (const role of user.roles) {
      const d = DEFAULT_ROLE_TASK_PERMISSIONS[role as Role];
      if (d) {
        for (const p of d.permissions) set.add(p); // fallback if a ROLE row was trimmed
        if (d.assignScope === 'ALL') scope = 'ALL';
        else if (d.assignScope === 'REPORTS' && scope === 'NONE') scope = 'REPORTS';
      }
    }
    return { permissions: [...set], assignScope: scope };
  }

  private async require(user: AuthUser, perm: TaskPermission): Promise<EffectiveTaskPermissions> {
    const eff = await this.effectivePermissions(user);
    if (!eff.permissions.includes(perm)) throw new ForbiddenException(`Requires task permission: ${perm}`);
    return eff;
  }

  /** employeeIds the user may act on with `perm` (view/update/complete scope). */
  private async actionableEmployeeIds(user: AuthUser, perm: TaskPermission): Promise<{ all: boolean; ids: string[] }> {
    const eff = await this.effectivePermissions(user);
    if (!eff.permissions.includes(perm)) throw new ForbiddenException(`Requires task permission: ${perm}`);
    if (eff.permissions.includes('task.view.all') && perm.startsWith('task.view')) return { all: true, ids: [] };
    const ids: string[] = [user.employeeId || ''];
    if (eff.permissions.includes('task.view.direct_reports') && !perm.startsWith('task.view')) {
      // update/complete act on people whose tasks you can see
    }
    if ((eff.permissions.includes('task.view.direct_reports') || eff.permissions.includes('task.update.assigned') || eff.permissions.includes('task.complete.assigned')) && !eff.permissions.includes('task.view.all')) {
      const reports = await this.employees.find({ managerId: user.employeeId }, { _id: 1 }).lean();
      ids.push(...reports.map((r: any) => String(r._id)));
    }
    if (eff.permissions.includes('task.view.all') || eff.assignScope === 'ALL') return { all: true, ids: [] };
    return { all: false, ids };
  }

  private async canActOn(user: AuthUser, perm: TaskPermission, employeeId: string): Promise<boolean> {
    const scope = await this.actionableEmployeeIds(user, perm);
    return scope.all || scope.ids.includes(employeeId);
  }

  // ---------- queries ----------

  async list(user: AuthUser, q: any) {
    const eff = await this.require(user, 'task.view.own');
    const filter: any = {};
    if (q.employeeId) {
      if (q.employeeId === user.employeeId) filter.employeeId = q.employeeId;
      else if (!(await this.canActOn(user, 'task.view.own', q.employeeId))) throw new ForbiddenException('Outside your task visibility scope');
      else filter.employeeId = q.employeeId;
    } else if (eff.permissions.includes('task.view.all') && q.scope === 'all') {
      // org-wide
    } else if (eff.permissions.includes('task.view.direct_reports') && q.scope === 'team') {
      const reports = await this.employees.find({ managerId: user.employeeId }, { _id: 1 }).lean();
      filter.employeeId = { $in: [user.employeeId, ...reports.map((r: any) => String(r._id))] };
    } else {
      filter.employeeId = user.employeeId;
    }
    if (q.from && q.to) filter.plannedDate = { $gte: q.from, $lte: q.to };
    else if (q.date) filter.plannedDate = q.date;
    if (q.status) filter.status = q.status;
    if (q.priority) filter.priority = q.priority;
    if (q.source) filter.source = q.source;
    if (q.project) filter.project = q.project;
    if (q.search) filter.title = { $regex: q.search, $options: 'i' };
    const sort: any = q.sort === 'priority' ? { priority: -1, plannedDate: 1 } : { plannedDate: 1, createdAt: 1 };
    const docs = await this.tasks.find(filter).sort(sort).limit(Number(q.limit) || 500).lean();
    const empIds = [...new Set(docs.map((d: any) => d.employeeId))];
    const emps = empIds.length ? await this.employees.find({ _id: { $in: empIds } }, { fullName: 1 }).lean() : [];
    const nameById = new Map(emps.map((e: any) => [String(e._id), e.fullName]));
    return {
      tasks: docs.map((d: any) => ({ ...d, id: String(d._id), employeeName: nameById.get(d.employeeId) || '' })),
      effective: eff,
      serverToday: istToday(),
    };
  }

  async summary(user: AuthUser, date: string, employeeId?: string) {
    const mine = user.employeeId || '';
    const target = employeeId && employeeId !== mine ? employeeId : mine;
    if (target !== mine && !(await this.canActOn(user, 'task.view.own', target))) {
      throw new ForbiddenException('Outside your task visibility scope');
    }
    const docs = await this.tasks.find({ employeeId: target, plannedDate: date }).lean();
    const count = (s: string) => docs.filter((d: any) => d.status === s).length;
    const total = docs.length;
    const completed = count('COMPLETED');
    const today = istToday();
    const overdue = docs.filter((d: any) => d.dueDate && d.dueDate < today && d.status !== 'COMPLETED' && d.status !== 'CANCELLED').length;
    return {
      date,
      total,
      completed,
      inProgress: count('IN_PROGRESS'),
      pending: count('NOT_STARTED'),
      blocked: count('BLOCKED'),
      onHold: count('ON_HOLD'),
      cancelled: count('CANCELLED'),
      carriedForward: docs.filter((d: any) => d.source === 'CARRIED_FORWARD').length,
      overdue,
      completionPercentage: total ? Math.round((completed / total) * 100) : 0,
    };
  }

  // ---------- create / assign ----------

  private auditEntry(user: AuthUser, action: string, detail: string) {
    return { at: new Date(), byUserId: user.userId, byName: user.name, action, detail };
  }

  private async notify(task: any, userId: string, title: string, message: string) {
    if (!userId) return;
    await this.queue
      .emit('task.assigned', String(task._id || task.id) + ':' + userId + ':' + Date.now(), [
        {
          kind: 'inApp',
          userId,
          title,
          message: message.slice(0, 180),
          category: 'TASKS',
          type: 'TASK_ASSIGNED',
          actionUrl: '/my-tasks',
          relatedEntityType: 'daily_task',
          relatedEntityId: String(task._id || task.id),
        },
      ])
      .catch((e) => this.logger.warn(`task notify: ${e.message}`));
  }

  /** Create own task. If the caller has assign rights and targets someone else, it routes to assign(). */
  async create(user: AuthUser, dto: any) {
    await this.require(user, 'task.create.own');
    if (dto.employeeId && dto.employeeId !== user.employeeId) return this.assign(user, { ...dto, employeeIds: [dto.employeeId], source: dto.source || 'MANAGER' });
    const doc = await this.tasks.create({
      ...dto,
      employeeId: user.employeeId,
      plannedDate: dto.plannedDate || istToday(),
      source: 'SELF',
      assignedByUserId: user.userId,
      assignedByName: user.name,
      audit: [this.auditEntry(user, 'CREATED', 'Self-planned task')],
    });
    return { ...doc.toObject(), id: String(doc._id) };
  }

  /** Assign one task to one or many employees independently (ad hoc / manager assigned). */
  async assign(user: AuthUser, dto: any) {
    const eff = await this.require(user, 'task.assign.to_employees');
    const employeeIds: string[] = [...new Set<string>((dto.employeeIds || (dto.employeeId ? [dto.employeeId] : [])) as string[])];
    if (!employeeIds.length) throw new BadRequestException('At least one assignee is required');
    const emps = await this.employees.find({ _id: { $in: employeeIds } }).lean();
    if (emps.length !== employeeIds.length) throw new BadRequestException('Unknown assignee in list');
    const created: any[] = [];
    for (const emp of emps) {
      if (eff.assignScope !== 'ALL') {
        if (eff.assignScope !== 'REPORTS') throw new ForbiddenException('Your assignment scope does not allow ad hoc assignment');
        if (String((emp as any).managerId) !== user.employeeId) {
          throw new ForbiddenException(`You can only assign to your direct reports (${(emp as any).fullName})`);
        }
      }
      const doc = await this.tasks.create({
        title: dto.title,
        description: dto.description,
        project: dto.project,
        category: dto.category,
        plannedDate: dto.plannedDate || istToday(),
        dueDate: dto.dueDate,
        dueTime: dto.dueTime,
        priority: dto.priority || 'MEDIUM',
        source: dto.source === 'ADHOC' ? 'ADHOC' : 'MANAGER',
        checklist: dto.checklist || [],
        apmWorkItemId: dto.apmWorkItemId,
        apmWorkItemIdentifier: dto.apmWorkItemIdentifier,
        attachments: dto.attachments || [],
        instructions: dto.instructions,
        estimatedEffortHours: dto.estimatedEffortHours,
        employeeId: String((emp as any)._id),
        assignedByUserId: user.userId,
        assignedByName: user.name,
        audit: [this.auditEntry(user, 'ASSIGNED', `Assigned to ${(emp as any).fullName}`)],
      });
      created.push({ ...doc.toObject(), id: String(doc._id), employeeName: (emp as any).fullName });
      await this.notify(doc, String((emp as any).userId), `📌 New task from ${user.name}`, `${dto.title} — planned ${doc.plannedDate}`);
    }
    return { assigned: created.length, tasks: created };
  }

  // ---------- update / progress / status ----------

  private async getTaskOrThrow(id: string) {
    const doc = await this.tasks.findById(id);
    if (!doc) throw new NotFoundException('Task not found');
    return doc;
  }

  async update(user: AuthUser, id: string, patch: any) {
    const doc = await this.getTaskOrThrow(id);
    const own = doc.employeeId === user.employeeId;
    if (!own) {
      await this.require(user, 'task.update.assigned');
      if (!(await this.canActOn(user, 'task.update.assigned', doc.employeeId))) {
        throw new ForbiddenException('Outside your task scope');
      }
    }
    const mutable = ['title', 'description', 'project', 'category', 'dueDate', 'dueTime', 'priority', 'instructions', 'estimatedEffortHours', 'checklist', 'attachments', 'plannedDate'];
    const applied: string[] = [];
    for (const k of mutable) if (patch[k] !== undefined) { (doc as any)[k] = patch[k]; applied.push(k); }
    if (own && !user.roles.includes('HR_ADMIN')) {
      // employees keep edit rights on their own tasks
    }
    doc.audit.push(this.auditEntry(user, 'UPDATED', `Fields: ${applied.join(', ') || 'none'}`));
    await doc.save();
    if (!own) {
      const emp = await this.employees.findById(doc.employeeId).lean();
      await this.notify(doc, String((emp as any)?.userId || ''), `✏️ ${user.name} updated your task`, `${doc.title} (${applied.join(', ')})`);
    }
    return { ...doc.toObject(), id: String(doc._id) };
  }

  async setProgress(user: AuthUser, id: string, progress: number, note?: string) {
    const doc = await this.getTaskOrThrow(id);
    if (doc.employeeId !== user.employeeId) await this.require(user, 'task.update.assigned');
    if (doc.status === 'CANCELLED') throw new BadRequestException('Cancelled tasks cannot progress');
    const p = Math.max(0, Math.min(100, Math.round(progress)));
    if (p === 100) return this.complete(user, id, note);
    doc.progress = p;
    if (doc.status === 'NOT_STARTED' || doc.status === 'BLOCKED' || doc.status === 'ON_HOLD') doc.status = 'IN_PROGRESS';
    doc.audit.push(this.auditEntry(user, 'PROGRESS', `${p}%${note ? ` — ${note}` : ''}`));
    await doc.save();
    return { ...doc.toObject(), id: String(doc._id) };
  }

  async setStatus(user: AuthUser, id: string, status: string, extra?: any) {
    const doc = await this.getTaskOrThrow(id);
    const own = doc.employeeId === user.employeeId;
    if (!own) await this.require(user, 'task.update.assigned');
    switch (status) {
      case 'COMPLETED':
        return this.complete(user, id, extra?.note);
      case 'NOT_STARTED':
        doc.status = 'NOT_STARTED';
        doc.progress = 0;
        break;
      case 'BLOCKED':
        if (!extra?.blockedReason && !doc.blockedReason) throw new BadRequestException('Blocked reason is required');
        doc.blockedReason = extra?.blockedReason || doc.blockedReason;
        doc.status = 'BLOCKED'; // progress retained
        break;
      case 'ON_HOLD':
      case 'CANCELLED':
      case 'IN_PROGRESS':
        doc.status = status; // progress retained
        if (status === 'IN_PROGRESS' && doc.progress === 0) doc.progress = 5; // signal started
        break;
      default:
        throw new BadRequestException(`Unknown status: ${status}`);
    }
    doc.audit.push(this.auditEntry(user, 'STATUS', `${status}${extra?.blockedReason ? ` — ${extra.blockedReason}` : ''}`));
    await doc.save();
    return { ...doc.toObject(), id: String(doc._id) };
  }

  /** Complete — own task always; management needs task.complete.assigned. Server-timestamped. */
  async complete(user: AuthUser, id: string, note?: string) {
    const doc = await this.getTaskOrThrow(id);
    const own = doc.employeeId === user.employeeId;
    if (!own) await this.require(user, 'task.complete.assigned');
    if (!own && !(await this.canActOn(user, 'task.complete.assigned', doc.employeeId))) {
      throw new ForbiddenException('Outside your completion scope');
    }
    doc.progress = 100; // Completed requires 100%
    doc.status = 'COMPLETED';
    doc.completedAt = new Date(); // server timestamp
    doc.completedByUserId = user.userId;
    doc.completedByName = user.name;
    if (note) doc.completionNote = note;
    doc.audit.push(this.auditEntry(user, 'COMPLETED', own ? 'Completed by assignee' : `Management override by ${user.name}${note ? ` — ${note}` : ''}`));
    await doc.save();
    if (!own) {
      const emp = await this.employees.findById(doc.employeeId).lean();
      await this.notify(doc, String((emp as any)?.userId || ''), `✅ ${user.name} marked your task complete`, doc.title);
    }
    return { ...doc.toObject(), id: String(doc._id) };
  }

  /** Reopen — requires reason + revised progress. */
  async reopen(user: AuthUser, id: string, reason: string, progress: number) {
    if (!reason || reason.trim().length < 3) throw new BadRequestException('A reopen reason is required');
    await this.require(user, 'task.reopen');
    const doc = await this.getTaskOrThrow(id);
    const own = doc.employeeId === user.employeeId;
    if (!own && !(await this.canActOn(user, 'task.reopen', doc.employeeId))) {
      // managers with update rights over the assignee may also reopen
      if (!(await this.canActOn(user, 'task.update.assigned', doc.employeeId))) throw new ForbiddenException('Outside your reopen scope');
    }
    if (doc.status !== 'COMPLETED') throw new BadRequestException('Only completed tasks can be reopened');
    doc.reopenReason = reason;
    doc.progress = Math.max(0, Math.min(99, Math.round(progress)));
    doc.status = 'IN_PROGRESS';
    doc.completedAt = undefined;
    doc.completedByUserId = undefined;
    doc.completedByName = undefined;
    doc.audit.push(this.auditEntry(user, 'REOPENED', `${reason} — revised progress ${doc.progress}%`));
    await doc.save();
    return { ...doc.toObject(), id: String(doc._id) };
  }

  async comment(user: AuthUser, id: string, text: string) {
    if (!text?.trim()) throw new BadRequestException('Comment text required');
    const doc = await this.getTaskOrThrow(id);
    if (doc.employeeId !== user.employeeId) await this.require(user, 'task.update.assigned');
    doc.comments.push({ byUserId: user.userId, byName: user.name, text: text.trim(), at: new Date() });
    await doc.save();
    return { ...doc.toObject(), id: String(doc._id) };
  }

  async duplicate(user: AuthUser, id: string) {
    const doc = await this.getTaskOrThrow(id);
    const copy = doc.toObject();
    delete (copy as any)._id; delete (copy as any).createdAt; delete (copy as any).updatedAt;
    delete (copy as any).comments; delete (copy as any).audit;
    const created = await this.tasks.create({
      ...copy,
      status: 'NOT_STARTED',
      progress: 0,
      completedAt: undefined,
      completedByUserId: undefined,
      completedByName: undefined,
      source: doc.employeeId === user.employeeId ? 'SELF' : 'MANAGER',
      audit: [this.auditEntry(user, 'DUPLICATED', `Duplicated from ${String(doc._id)}`)],
    });
    return { ...created.toObject(), id: String(created._id) };
  }

  /** Reassign with audit trail. */
  async reassign(user: AuthUser, id: string, employeeId: string, reason?: string) {
    const eff = await this.require(user, 'task.assign.to_employees');
    const doc = await this.getTaskOrThrow(id);
    if (doc.employeeId === employeeId) throw new BadRequestException('Task already belongs to that employee');
    const emp: any = await this.employees.findById(employeeId).lean();
    if (!emp) throw new NotFoundException('Target employee not found');
    if (eff.assignScope !== 'ALL' && !(eff.assignScope === 'REPORTS' && String(emp.managerId) === user.employeeId)) {
      throw new ForbiddenException('Outside your assignment scope');
    }
    if (!doc.originalEmployeeId) doc.originalEmployeeId = doc.employeeId;
    doc.audit.push(this.auditEntry(user, 'REASSIGNED', `${doc.employeeId} → ${employeeId}${reason ? ` — ${reason}` : ''}`));
    doc.employeeId = employeeId;
    doc.assignedByUserId = user.userId;
    doc.assignedByName = user.name;
    await doc.save();
    await this.notify(doc, String(emp.userId), `📌 ${user.name} assigned you a task`, doc.title);
    return { ...doc.toObject(), id: String(doc._id) };
  }

  async bulk(user: AuthUser, ids: string[], action: string, value?: any) {
    if (!ids?.length) throw new BadRequestException('No tasks selected');
    const out: any[] = [];
    for (const id of ids) {
      try {
        if (action === 'status') out.push(await this.setStatus(user, id, value?.status, value));
        else if (action === 'progress') out.push(await this.setProgress(user, id, Number(value), value?.note));
        else if (action === 'delete') {
          const doc = await this.getTaskOrThrow(id);
          if (doc.employeeId !== user.employeeId) await this.require(user, 'task.update.assigned');
          await this.tasks.deleteOne({ _id: id });
          out.push({ id, deleted: true });
        } else throw new BadRequestException(`Unknown bulk action: ${action}`);
      } catch (e: any) {
        out.push({ id, error: e.message });
      }
    }
    return { results: out };
  }

  // ---------- end-of-day ----------

  async submitEod(user: AuthUser, dto: { date?: string; summary?: string; blockers?: string; carryForward?: boolean }) {
    const date = dto.date || istToday();
    const docs = await this.tasks.find({ employeeId: user.employeeId, plannedDate: date }).lean();
    const count = (s: string) => docs.filter((d: any) => d.status === s).length;
    const open = docs.filter((d: any) => !['COMPLETED', 'CANCELLED'].includes(d.status));
    let carried = 0;
    if (dto.carryForward) {
      const next = addDays(date, 1);
      for (const t of open) {
        await this.tasks.create({
          title: t.title,
          description: t.description,
          project: t.project,
          category: t.category,
          plannedDate: next,
          dueDate: t.dueDate,
          dueTime: t.dueTime,
          source: 'CARRIED_FORWARD',
          priority: t.priority,
          status: t.status === 'NOT_STARTED' ? 'NOT_STARTED' : t.status,
          progress: t.progress, // Blocked / On Hold retain progress
          blockedReason: t.blockedReason,
          checklist: t.checklist,
          apmWorkItemId: t.apmWorkItemId,
          apmWorkItemIdentifier: t.apmWorkItemIdentifier,
          estimatedEffortHours: t.estimatedEffortHours,
          employeeId: user.employeeId,
          carryForwardCount: (t.carryForwardCount || 0) + 1,
          assignedByUserId: t.assignedByUserId,
          assignedByName: t.assignedByName,
          audit: [this.auditEntry(user, 'CARRIED_FORWARD', `Carried from ${date} (pass #${(t.carryForwardCount || 0) + 1})`)],
        });
        carried++;
      }
    }
    const stats = {
      total: docs.length,
      completed: count('COMPLETED'),
      inProgress: count('IN_PROGRESS'),
      pending: count('NOT_STARTED'),
      blocked: count('BLOCKED'),
      onHold: count('ON_HOLD'),
      cancelled: count('CANCELLED'),
    };
    await this.eod.updateOne(
      { employeeId: user.employeeId, date },
      {
        $set: {
          summary: dto.summary,
          blockers: dto.blockers,
          carryForwardCount: carried,
          stats,
          submittedByUserId: user.userId,
        },
      },
      { upsert: true },
    );
    return { date, stats, carriedForward: carried };
  }

  async listEod(user: AuthUser, from: string, to: string) {
    return this.eod
      .find({ employeeId: user.employeeId, date: { $gte: from, $lte: to } })
      .sort({ date: -1 })
      .lean();
  }

  // ---------- analytics (Employee Work Performance) ----------

  async analytics(user: AuthUser, q: { from?: string; to?: string; employeeId?: string }) {
    await this.require(user, 'task.view.analytics');
    const to = q.to || istToday();
    const from = q.from || addDays(to, -29);
    const scope = await this.actionableEmployeeIds(user, 'task.view.own');
    const filter: any = { plannedDate: { $gte: from, $lte: to } };
    if (q.employeeId) {
      if (!scope.all && !scope.ids.includes(q.employeeId)) throw new ForbiddenException('Outside your analytics scope');
      filter.employeeId = q.employeeId;
    } else if (!scope.all) {
      filter.employeeId = { $in: scope.ids };
    }
    const docs = await this.tasks.find(filter).lean();
    const empIds = [...new Set(docs.map((d: any) => d.employeeId))];
    const emps = empIds.length ? await this.employees.find({ _id: { $in: empIds } }, { fullName: 1, designation: 1 }).lean() : [];
    const byEmp = new Map(emps.map((e: any) => [String(e._id), e]));
    const perEmployee = empIds.map((eid) => {
      const mine = docs.filter((d: any) => d.employeeId === eid);
      const completed = mine.filter((d: any) => d.status === 'COMPLETED');
      const onTime = completed.filter((d: any) => !d.dueDate || (d.completedAt && d.completedAt.toISOString().slice(0, 10) <= d.dueDate));
      const overdue = mine.filter((d: any) => d.dueDate && d.dueDate < to && !['COMPLETED', 'CANCELLED'].includes(d.status));
      const carried = mine.filter((d: any) => d.source === 'CARRIED_FORWARD');
      const days = new Set(mine.map((d: any) => d.plannedDate)).size || 1;
      return {
        employeeId: eid,
        employeeName: byEmp.get(eid)?.fullName || '',
        designation: byEmp.get(eid)?.designation || '',
        total: mine.length,
        completed: completed.length,
        completionRate: mine.length ? Math.round((completed.length / mine.length) * 100) : 0,
        onTimeRate: completed.length ? Math.round((onTime.length / completed.length) * 100) : 0,
        overdue: overdue.length,
        blocked: mine.filter((d: any) => d.status === 'BLOCKED').length,
        carryForwards: carried.length,
        avgTasksPerDay: Math.round((mine.length / days) * 10) / 10,
      };
    }).sort((a, b) => b.completionRate - a.completionRate);
    const total = docs.length;
    const completed = docs.filter((d: any) => d.status === 'COMPLETED').length;
    return {
      from, to,
      overall: {
        total,
        completed,
        completionRate: total ? Math.round((completed / total) * 100) : 0,
        activeEmployees: empIds.length,
      },
      perEmployee,
    };
  }

  // ---------- admin config ----------

  async listConfig(user: AuthUser) {
    await this.require(user, 'task.manage.settings');
    const rows = await this.perms.find().lean();
    const emps = rows.filter((r: any) => r.userId).length
      ? await this.employees.find({ userId: { $in: rows.filter((r: any) => r.userId).map((r: any) => r.userId) } }, { fullName: 1, userId: 1 }).lean()
      : [];
      const nameByUser = new Map(emps.map((e: any) => [String(e.userId), e.fullName]));
    return {
      permissions: ALL_TASK_PERMISSIONS,
      rows: rows.map((r: any) => ({ ...r, id: String(r._id), userName: r.userId ? nameByUser.get(String(r.userId)) || '' : undefined })),
    };
  }

  async saveConfig(user: AuthUser, row: any) {
    await this.require(user, 'task.manage.settings');
    if (row.kind === 'ROLE' && row.role) {
      await this.perms.updateOne(
        { kind: 'ROLE', role: row.role },
        { $set: { permissions: row.permissions || [], assignScope: row.assignScope || 'NONE', note: row.note } },
        { upsert: true },
      );
    } else if (row.kind === 'USER' && row.userId) {
      await this.perms.updateOne(
        { kind: 'USER', userId: row.userId },
        { $set: { permissions: row.permissions || [], revoked: row.revoked || [], assignScope: row.assignScope || 'NONE', note: row.note } },
        { upsert: true },
      );
    } else {
      throw new BadRequestException('Config row needs kind=ROLE+role or kind=USER+userId');
    }
    return this.listConfig(user);
  }

  async deleteConfig(user: AuthUser, id: string) {
    await this.require(user, 'task.manage.settings');
    await this.perms.deleteOne({ _id: id });
    return { deleted: true };
  }

  /** Directory of assignable employees within the caller's scope (for the assign drawer). */
  async assignableEmployees(user: AuthUser) {
    const eff = await this.require(user, 'task.assign.to_employees');
    const filter: any = { status: { $ne: 'EXITED' } };
    if (eff.assignScope === 'REPORTS') filter.managerId = user.employeeId;
    const emps = await this.employees.find(filter, { fullName: 1, designation: 1, officialEmail: 1 }).sort({ fullName: 1 }).lean();
    return emps.map((e: any) => ({ id: String(e._id), fullName: e.fullName, designation: e.designation }));
  }
}
