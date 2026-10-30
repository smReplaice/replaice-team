import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  DailyGreeting,
  DailyGreetingDocument,
  EmployeeCelebrationPreferences,
  EmployeeCelebrationPreferencesDocument,
} from './daily-greeting.schema';
import { RecognitionCard, RecognitionCardDocument } from './team-vibes.schema';
import { Employee, EmployeeDocument } from '../employees/employee.schema';
import { PerformanceGoal, PerformanceGoalDocument } from '../performance/performance.schema';
import { LeaveType, LeaveTypeDocument } from '../leave/leave.schema';
import { Model as LeaveModel } from 'mongoose';

export interface SanitizedGreetingContext {
  preferredName: string;
  department?: string;
  dayOfWeek: string;
  timeOfDay: 'morning' | 'afternoon' | 'evening';
  localDate: string;
  occasions: string[]; // ranked, max 2 used
  facts: string[]; // ONLY these facts may be referenced by the LLM
}

/**
 * Read-only context engine (spec §3): pulls the minimum necessary data through
 * predefined, employee-scoped repository functions, sanitizes it into a tiny
 * fact list, and NEVER passes raw documents, confidential fields or DB access
 * to the model. The LLM receives only this object.
 */
@Injectable()
export class GreetingContextService {
  constructor(
    @InjectModel(Employee.name) private employees: Model<EmployeeDocument>,
    @InjectModel(RecognitionCard.name) private cards: Model<RecognitionCardDocument>,
    @InjectModel(PerformanceGoal.name) private goals: Model<PerformanceGoalDocument>,
    @InjectModel(LeaveType.name) private leaveTypes: Model<LeaveTypeDocument>,
    @InjectModel('LeaveRequest') private leaves: LeaveModel<any>,
    @InjectModel(EmployeeCelebrationPreferences.name)
    private prefs: Model<EmployeeCelebrationPreferencesDocument>,
  ) {}

  private istNow() {
    return new Date(Date.now() + 5.5 * 3600_000);
  }

  private localDateKey(): string {
    return this.istNow().toISOString().slice(0, 10);
  }

  private async recentCompletedGoal(employeeId: string, since: Date) {
    return this.goals.findOne({ employeeId, progress: { $gte: 100 }, updatedAt: { $gte: since } }).lean();
  }

  async getPreferences(employeeId: string) {
    return this.prefs.findOneAndUpdate(
      { employeeId },
      { $setOnInsert: { employeeId } },
      { upsert: true, new: true },
    );
  }

  async updatePreferences(employeeId: string, patch: Record<string, any>) {
    const allowed = [
      'showBirthdayGreeting',
      'shareBirthdayWithTeam',
      'showWorkAnniversary',
      'shareWorkAnniversaryWithTeam',
      'enableReturnFromLeaveGreeting',
      'enableSickLeaveReturnGreeting',
      'recognitionVisibilityPreference',
      'shareWelcomePost',
    ];
    const $set: any = {};
    for (const k of allowed) if (patch[k] !== undefined) $set[k] = patch[k];
    return this.prefs.findOneAndUpdate({ employeeId }, { $set }, { upsert: true, new: true });
  }

  /** Ranked occasions per spec §3 (configurable order). */
  async buildContext(employeeId: string): Promise<SanitizedGreetingContext> {
    const ist = this.istNow();
    const localDate = this.localDateKey();
    const hour = ist.getUTCHours();
    const timeOfDay = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const dayOfWeek = days[ist.getUTCDay()];

    const emp: any = await this.employees.findById(employeeId).lean();
    const prefs = await this.getPreferences(employeeId);
    const preferredName = emp?.preferredName || emp?.fullName?.split(' ')[0] || 'there';

    const occasions: string[] = [];
    const facts: string[] = [];

    // birthday (opt-in)
    if (emp?.dob && prefs.showBirthdayGreeting) {
      const dob = new Date(emp.dob).toISOString().slice(5, 10);
      if (dob === localDate.slice(5, 10)) {
        occasions.push('BIRTHDAY');
        facts.push(`Today is ${preferredName}'s birthday.`);
      }
    }
    // work anniversary
    if (emp?.joiningDate && prefs.showWorkAnniversary) {
      const j = new Date(emp.joiningDate).toISOString().slice(5, 10);
      if (j === localDate.slice(5, 10) && localDate.slice(0, 4) > new Date(emp.joiningDate).toISOString().slice(0, 4)) {
        occasions.push('ANNIVERSARY');
        const years = Number(localDate.slice(0, 4)) - Number(new Date(emp.joiningDate).toISOString().slice(0, 4));
        facts.push(`Today completes ${years} year(s) at the company.`);
      }
    }
    // first month milestone
    if (emp?.joiningDate) {
      const joined = new Date(emp.joiningDate);
      const oneMonth = new Date(joined.getTime() + 30 * 86400000).toISOString().slice(0, 10);
      if (oneMonth === localDate) {
        occasions.push('FIRST_MONTH');
        facts.push('Today marks one month since joining.');
      }
      const firstWeek = new Date(joined.getTime() + 6 * 86400000).toISOString().slice(0, 10);
      if (firstWeek === localDate) {
        occasions.push('FIRST_WEEK');
        facts.push('First week at the company just completed.');
      }
    }
    // recent published recognition (7d)
    const weekAgo = new Date(Date.now() - 7 * 86400000);
    const recentCards = await this.cards
      .find({ recipientId: employeeId, status: 'PUBLISHED', createdAt: { $gte: weekAgo } })
      .limit(5)
      .lean();
    if (recentCards.length && !occasions.some((o) => ['BIRTHDAY', 'ANNIVERSARY', 'FIRST_MONTH'].includes(o))) {
      occasions.push('RECOGNITION');
      facts.push(`Received ${recentCards.length} recognition card(s) from colleagues this week.`);
    }
    // recently completed performance goal (deterministic data)
    const completedGoal = await this.recentCompletedGoal(employeeId, weekAgo);
    if (completedGoal && !occasions.some((o) => ['BIRTHDAY', 'ANNIVERSARY'].includes(o))) {
      occasions.push('GOAL_COMPLETED');
      facts.push('Recently completed one of their performance goals.');
    }
    // welcome back from leave (approved leave ended within last 3 days) — generic only
    if (prefs.enableReturnFromLeaveGreeting) {
      const lv: any = await this.leaves
        .findOne({
          employeeId,
          status: 'APPROVED',
          endDate: { $gte: new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10), $lt: localDate },
        })
        .lean();
      if (lv) {
        occasions.push('WELCOME_BACK');
        // Sick-leave-specific wording only with explicit opt-in; never shown to others
        let sickOptIn = false;
        try {
          const slType: any = await this.leaveTypes.findOne({ code: 'SL' }).lean();
          sickOptIn = !!slType && String(lv.leaveTypeId) === String(slType._id) && prefs.enableSickLeaveReturnGreeting;
        } catch { /* leave-type lookup is best-effort */ }
        facts.push(sickOptIn
          ? 'Recently returned from sick leave (a gentle feeling-better welcome is appropriate).'
          : 'Recently returned from approved time off.');
      }
    }
    if (dayOfWeek === 'Friday') occasions.push('FRIDAY');
    if (dayOfWeek === 'Monday') occasions.push('MONDAY');
    if (!occasions.length) occasions.push('REGULAR');

    return {
      preferredName,
      dayOfWeek,
      timeOfDay,
      localDate,
      occasions: occasions.slice(0, 2),
      facts: facts.slice(0, 2),
    };
  }
}

