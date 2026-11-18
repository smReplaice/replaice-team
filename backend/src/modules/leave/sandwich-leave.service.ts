import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  LeavePolicyConfig, LeavePolicyConfigDocument,
  SandwichLeaveRecord, SandwichLeaveRecordDocument,
} from './leave-policy.schema';
import { LeaveRequest, LeaveRequestDocument } from './leave.schema';

export interface SandwichAnalysis {
  triggerDates: string[];
  sandwichDates: string[];
  totalDeductionDays: number;
  applicable: boolean;
  reason: string;
}

@Injectable()
export class SandwichLeaveService {
  private readonly logger = new Logger(SandwichLeaveService.name);

  constructor(
    @InjectModel(LeavePolicyConfig.name) private policyModel: Model<LeavePolicyConfigDocument>,
    @InjectModel(SandwichLeaveRecord.name) private records: Model<SandwichLeaveRecordDocument>,
    @InjectModel(LeaveRequest.name) private requests: Model<LeaveRequestDocument>,
  ) {}

  async getPolicy(): Promise<LeavePolicyConfigDocument> {
    let doc = await this.policyModel.findOne().sort({ version: -1 });
    if (!doc) {
      doc = await this.policyModel.create({ version: 1 });
    }
    return doc;
  }

  async updatePolicy(patch: any): Promise<LeavePolicyConfigDocument> {
    const current = await this.getPolicy();
    const old = current.toObject();
    Object.assign(current, patch);
    current.version = current.version + 1;
    await current.save();
    return current;
  }

  /**
   * Check if a date is a non-working day (weekly off or holiday).
   * Returns the reason if non-working, null if working.
   */
  private async isNonWorkingDay(
    dateKey: string,
    weeklyOffDays: number[],
    holidays: Map<string, string>,
  ): Promise<string | null> {
    const dow = new Date(`${dateKey}T00:00:00Z`).getUTCDay();
    if (weeklyOffDays.includes(dow)) return 'WEEKLY_OFF';
    if (holidays.has(dateKey)) return 'HOLIDAY';
    return null;
  }

  /**
   * Get all dates in a range (inclusive).
   */
  private getDatesBetween(start: string, end: string): string[] {
    const dates: string[] = [];
    let d = new Date(`${start}T00:00:00Z`);
    const stop = new Date(`${end}T00:00:00Z`);
    while (d <= stop) {
      dates.push(d.toISOString().slice(0, 10));
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return dates;
  }

  /**
   * Analyze whether sandwich leave applies to a given leave request.
   * Detects intervening weekly-offs/holidays between working day leaves.
   */
  async analyzeSandwich(params: {
    employeeId: string;
    leaveTypeCode: string;
    startDate: string;
    endDate: string;
    holidays: Map<string, string>;
    existingApprovedLeaves: { startDate: string; endDate: string; leaveTypeCode: string; status: string }[];
  }): Promise<SandwichAnalysis> {
    const policy = await this.getPolicy();
    if (!policy.sandwichEnabled) {
      return { triggerDates: [], sandwichDates: [], totalDeductionDays: 0, applicable: false, reason: 'SANDWICH_DISABLED' };
    }
    if (!policy.sandwichApplicableTypes.includes(params.leaveTypeCode)) {
      return { triggerDates: [], sandwichDates: [], totalDeductionDays: 0, applicable: false, reason: 'TYPE_EXEMPT' };
    }

    const weeklyOffDays = policy.weeklyOffDays || [0, 6];
    const sandwichDates: string[] = [];
    const triggerDates: string[] = [];

    // Collect all dates requested for this leave
    const requestedDates = this.getDatesBetween(params.startDate, params.endDate);

    // Collect all approved leave dates for this employee (excluding this request)
    const approvedDates = new Set<string>();
    for (const lv of params.existingApprovedLeaves) {
      if (lv.status === 'APPROVED') {
        for (const d of this.getDatesBetween(lv.startDate, lv.endDate)) {
          approvedDates.add(d);
        }
      }
    }

    // Check dates BEFORE the requested range: look back from startDate
    let cursor = new Date(`${params.startDate}T00:00:00Z`);
    for (let i = 0; i < 30; i++) {
      cursor.setUTCDate(cursor.getUTCDate() - 1);
      const dateKey = cursor.toISOString().slice(0, 10);
      const nonWorking = await this.isNonWorkingDay(dateKey, weeklyOffDays, params.holidays);
      if (nonWorking) {
        // Potential sandwich date — check if there's leave on or before it
        if (approvedDates.has(dateKey)) {
          // Already on leave (this date was previously counted)
          // Keep looking backward for the actual working-day trigger
          continue;
        }
        sandwichDates.push(dateKey);
      } else {
        // Working day — check if there's approved leave on this day
        if (approvedDates.has(dateKey)) {
          triggerDates.push(dateKey);
          break; // Found the trigger on the before-side
        } else {
          // No leave on this working day → no sandwich from before-side
          break;
        }
      }
    }

    // Check dates AFTER the requested range
    cursor = new Date(`${params.endDate}T00:00:00Z`);
    for (let i = 0; i < 30; i++) {
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      const dateKey = cursor.toISOString().slice(0, 10);
      const nonWorking = await this.isNonWorkingDay(dateKey, weeklyOffDays, params.holidays);
      if (nonWorking) {
        if (approvedDates.has(dateKey)) {
          continue;
        }
        sandwichDates.push(dateKey);
      } else {
        if (approvedDates.has(dateKey)) {
          triggerDates.push(dateKey);
          break;
        } else {
          break;
        }
      }
    }

    // Sandwich applies only if we found triggers on BOTH sides
    if (triggerDates.length === 0) {
      return { triggerDates: [], sandwichDates: [], totalDeductionDays: 0, applicable: false, reason: 'NO_TRIGGER' };
    }

    // Remove any sandwich dates that are already in the requested range or already on leave
    const validSandwichDates = sandwichDates.filter(
      (d) => !requestedDates.includes(d) && !approvedDates.has(d),
    );

    if (validSandwichDates.length === 0) {
      return { triggerDates, sandwichDates: [], totalDeductionDays: 0, applicable: false, reason: 'NO_NEW_SANDWICH_DAYS' };
    }

    // Sort dates
    validSandwichDates.sort();
    triggerDates.sort();

    return {
      triggerDates,
      sandwichDates: validSandwichDates,
      totalDeductionDays: validSandwichDates.length,
      applicable: true,
      reason: 'SANDWICH_APPLIED',
    };
  }

  /**
   * Create a sandwich record and deduct additional days from ledger.
   */
  async applySandwich(
    employeeId: string,
    leaveRequestId: string,
    analysis: SandwichAnalysis,
    leaveTypeId: string,
    byUserId: string,
  ): Promise<void> {
    if (!analysis.applicable || analysis.sandwichDates.length === 0) return;

    await this.records.updateOne(
      { leaveRequestId },
      {
        $set: {
          employeeId,
          leaveRequestId,
          triggerDates: analysis.triggerDates,
          sandwichDates: analysis.sandwichDates,
          totalDeductionDays: analysis.totalDeductionDays,
          status: 'ACTIVE',
        },
      },
      { upsert: true },
    );
    this.logger.log(`Sandwich applied for ${employeeId}: +${analysis.sandwichDates.length}d (${analysis.sandwichDates.join(',')})`);
  }

  /**
   * Reverse sandwich deductions when leave is cancelled/rejected/withdrawn.
   */
  async reverseSandwich(leaveRequestId: string, reason: string, byUserId: string): Promise<void> {
    const rec = await this.records.findOne({ leaveRequestId, status: 'ACTIVE' });
    if (!rec) return;
    rec.status = 'REVERSED';
    rec.reversal = { reason, at: new Date(), byUserId };
    await rec.save();
    this.logger.log(`Sandwich reversed for request ${leaveRequestId} (${rec.totalDeductionDays}d returned)`);
  }

  /**
   * Calculate total chargeable days including sandwich.
   */
  async calculateTotalDeductionDays(
    requestedDays: number,
    analysis: SandwichAnalysis,
  ): Promise<number> {
    return requestedDays + (analysis.applicable ? analysis.totalDeductionDays : 0);
  }
}
