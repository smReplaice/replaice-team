import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, FilterQuery } from 'mongoose';
import { Employee, EmployeeDocument } from './employee.schema';
import { Department, DepartmentDocument } from '../departments/organization.schema';
import { AuthUser } from '../../common/constants';

/** Fields an employee may edit directly on their own profile. */
export const SELF_EDITABLE = [
  'preferredName',
  'personalEmail',
  'mobile',
  'address',
  'emergencyContact',
  'photoKey',
  'dob',
];

/** Fields only HR may change. */
export const HR_PROTECTED = [
  'fullName',
  'officialEmail',
  'departmentId',
  'designation',
  'employmentType',
  'joiningDate',
  'probationMonths',
  'managerId',
  'secondaryManagerId',
  'locationId',
  'status',
  'confidential',
];

const DIRECTORY_FIELDS =
  'fullName preferredName designation departmentId managerId locationId status employmentType employmentType joiningDate photoKey employeeCode officialEmail';

@Injectable()
export class EmployeesService {
  constructor(
    @InjectModel(Employee.name) private model: Model<EmployeeDocument>,
    @InjectModel(Department.name) private deptModel: Model<DepartmentDocument>,
  ) {}

  async create(data: Partial<Employee>): Promise<EmployeeDocument> {
    const count = await this.model.countDocuments();
    const employeeCode =
      data.employeeCode || `EMP-${String(count + 1).padStart(4, '0')}`;
    if (data.probationMonths && data.joiningDate) {
      const end = new Date(data.joiningDate);
      end.setUTCMonth(end.getUTCMonth() + data.probationMonths);
      data.probationEndDate = end;
    }
    return this.model.create({ ...data, employeeCode });
  }

  async list(filter: FilterQuery<EmployeeDocument> = {}, select?: string) {
    return this.model.find({ archived: { $ne: true }, ...filter }, select).sort({ fullName: 1 }).lean();
  }

  async findById(id: string): Promise<EmployeeDocument> {
    const emp = await this.model.findById(id);
    if (!emp) throw new NotFoundException('Employee not found');
    return emp;
  }

  async findByIds(ids: string[]) {
    return this.model.find({ _id: { $in: ids } }).lean();
  }

  async findByOfficialEmail(email: string) {
    return this.model.findOne({ officialEmail: email.toLowerCase() });
  }

  async update(id: string, patch: Partial<Employee>): Promise<EmployeeDocument> {
    if (patch.joiningDate || patch.probationMonths) {
      const emp = await this.findById(id);
      const joining = patch.joiningDate || emp.joiningDate;
      const months = patch.probationMonths ?? emp.probationMonths ?? 6;
      const end = new Date(joining);
      end.setUTCMonth(end.getUTCMonth() + months);
      patch.probationEndDate = end;
    }
    const emp = await this.model.findByIdAndUpdate(id, { $set: patch }, { new: true });
    if (!emp) throw new NotFoundException('Employee not found');
    return emp;
  }

  /** Circular-hierarchy check: walking up from `candidate` must never reach `employeeId`. */
  async assertNoCycle(employeeId: string, candidateManagerId?: string) {
    if (!candidateManagerId || candidateManagerId === employeeId) {
      throw new BadRequestException('Manager must be a different employee');
    }
    let current: EmployeeDocument | null = await this.findById(candidateManagerId);
    let hops = 0;
    while (current && hops < 100) {
      if (String(current._id) === employeeId) {
        throw new BadRequestException('This assignment would create a circular reporting hierarchy');
      }
      current = current.managerId ? await this.model.findById(current.managerId!) : null;
      hops++;
    }
  }

  async directReports(managerId: string) {
    return this.model
      .find({ managerId, status: { $ne: 'EXITED' }, archived: { $ne: true } })
      .select(DIRECTORY_FIELDS)
      .lean();
  }

  /** All descendants (org subtree) of a manager, excluding the manager. */
  async subtree(managerId: string): Promise<string[]> {
    const out = new Set<string>();
    let frontier = [managerId];
    let guard = 0;
    while (frontier.length && guard < 50) {
      const children = await this.model
        .find({ managerId: { $in: frontier }, status: { $ne: 'EXITED' } })
        .select('_id')
        .lean();
      frontier = children.map((c) => String(c._id)).filter((id) => !out.has(id));
      frontier.forEach((id) => out.add(id));
      guard++;
    }
    out.delete(managerId);
    return [...out];
  }

  /**
   * OrganizationChartService — normalized graph: one node per employee
   * (employeeId-keyed), edges from primary manager only (secondary oversight
   * stays in data but never duplicates nodes). Detects cycles, orphaned
   * manager refs and manager-less employees; directors form a leadership
   * group rendered side-by-side at the top.
   */
  async orgGraph() {
    const [emps, departments] = await Promise.all([
      this.model
        .find({ status: { $ne: 'EXITED' }, archived: { $ne: true } })
        .select('fullName designation departmentId managerId leadershipLevel photoKey status employeeCode')
        .lean(),
      this.deptModel.find().lean(),
    ]);
    const deptName = new Map<string, string>(departments.map((d: any) => [String(d._id), d.name]));

    const nodes = emps.map((e: any) => ({
      id: String(e._id),
      type: 'EMPLOYEE' as const,
      name: e.fullName,
      designation: e.designation,
      department: e.departmentId ? deptName.get(String(e.departmentId)) || null : null,
      departmentId: e.departmentId ? String(e.departmentId) : null,
      photoUrl: null as string | null, // signed photo URL when photos are uploaded
      leadershipLevel: e.leadershipLevel || null,
    }));
    const byId = new Map<string, any>(nodes.map((n: any) => [n.id, n]));
    const rawIds = new Set(emps.map((e: any) => String(e._id)));

    const issues: { code: string; employeeId: string; detail?: string }[] = [];
    const edges: { source: string; target: string; type: string }[] = [];
    const inCycle = new Set<string>();
    for (const e of emps as any[]) {
      const id = String(e._id);
      const mgr = e.managerId ? String(e.managerId) : null;
      if (!mgr) continue; // root (directors) or flagged below
      if (!rawIds.has(mgr)) {
        issues.push({ code: 'ORPHANED_MANAGER_REF', employeeId: id, detail: mgr });
        continue;
      }
      // cycle detection: walk up, if we revisit ourselves it's a cycle
      let cur: string | null = mgr;
      const path = new Set<string>();
      while (cur) {
        if (cur === id) { inCycle.add(id); break; }
        if (path.has(cur)) break; // pre-existing cycle upstream
        path.add(cur);
        const parent = (emps as any[]).find((x) => String(x._id) === cur);
        cur = parent?.managerId ? String(parent.managerId) : null;
      }
      if (!inCycle.has(id)) edges.push({ source: mgr, target: id, type: 'PRIMARY_REPORTING' });
    }
    for (const id of inCycle) {
      issues.push({ code: 'CYCLE', employeeId: id });
    }

    // leadership: explicit level, else designation contains 'director'
    const leadershipMemberIds = (emps as any[])
      .filter(
        (e: any) =>
          (e.leadershipLevel || '').toUpperCase() === 'DIRECTOR' ||
          /director/i.test(e.designation || ''),
      )
      .map((e: any) => String(e._id));

    // manager-less employees that are not leadership → unassigned bucket
    const unassignedIds = (emps as any[])
      .filter(
        (e: any) =>
          !e.managerId &&
          !leadershipMemberIds.includes(String(e._id)) &&
          !edges.some((edge) => edge.target === String(e._id)),
      )
      .map((e: any) => String(e._id));
    for (const id of unassignedIds) issues.push({ code: 'NO_MANAGER', employeeId: id });

    return {
      nodes,
      edges,
      leadershipGroup: { memberIds: leadershipMemberIds },
      unassigned: { memberIds: unassignedIds },
      issues,
    };
  }

  serialize(emp: EmployeeDocument | any, viewer: AuthUser) {
    const isHR = viewer.roles.includes('HR_ADMIN') || viewer.roles.includes('SUPER_ADMIN');
    const isFinance = viewer.roles.includes('FINANCE');
    const isSelf = viewer.employeeId === String(emp._id ?? emp.id);
    const obj = emp.toObject ? emp.toObject() : { ...emp };
    const id = String(obj._id ?? obj.id);
    if (isHR || (isFinance && !isSelf)) {
      // HR sees all; Finance needs bank details for payments but not CTC/identity docs
      if (!isHR) {
        delete obj.confidential?.panNumber;
        delete obj.confidential?.uanNumber;
      }
    } else {
      delete obj.confidential;
    }
    if (!isHR && !isSelf) {
      delete obj.personalEmail;
      delete obj.mobile;
      delete obj.dob;
      delete obj.gender;
      delete obj.address;
      delete obj.emergencyContact;
      delete obj.profileChangeRequests;
    }
    return { ...obj, id };
  }

  async assertCanView(viewer: AuthUser, employeeId: string) {
    if (viewer.roles.includes('HR_ADMIN') || viewer.roles.includes('SUPER_ADMIN')) return;
    if (viewer.employeeId === employeeId) return;
    if (viewer.roles.includes('MANAGER') && viewer.employeeId) {
      const team = await this.subtree(viewer.employeeId);
      if (team.includes(employeeId)) return;
    }
    if (viewer.roles.includes('LEADERSHIP') || viewer.roles.includes('FINANCE')) return;
    throw new ForbiddenException('Not allowed to view this employee');
  }

  /** Employee-initiated change request for protected fields (pending HR approval). */
  async requestProfileChange(employeeId: string, fields: Record<string, any>, reason: string) {
    const disallowed = Object.keys(fields).filter(
      (k) => !HR_PROTECTED.includes(k) || k === 'confidential',
    );
    if (disallowed.length) {
      throw new BadRequestException(`Field change requires HR approval and cannot be self-requested: ${disallowed.join(', ')}`);
    }
    const emp = await this.findById(employeeId);
    emp.profileChangeRequests.push({
      fields,
      reason,
      status: 'PENDING',
      requestedAt: new Date(),
    });
    await emp.save();
    return emp.profileChangeRequests[emp.profileChangeRequests.length - 1];
  }

  async decideProfileChange(
    employeeId: string,
    requestId: string,
    approve: boolean,
    decisionBy: string,
    comment?: string,
  ) {
    const emp = await this.findById(employeeId);
    const req = (emp.profileChangeRequests as any).id(requestId);
    if (!req) throw new NotFoundException('Change request not found');
    if (req.status !== 'PENDING') throw new BadRequestException('Request already decided');
    req.status = approve ? 'APPROVED' : 'REJECTED';
    req.decidedAt = new Date();
    req.decidedBy = decisionBy;
    req.comment = comment;
    if (approve) {
      await emp.set(req.fields as any).save();
    } else {
      await emp.save();
    }
    return req;
  }
}
