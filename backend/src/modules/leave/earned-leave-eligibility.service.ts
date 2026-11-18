import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Injectable, BadRequestException } from '@nestjs/common';
import { LeavePolicyConfig, LeavePolicyConfigDocument } from './leave-policy.schema';
import { EmployeesService } from '../employees/employees.service';

export interface EligibilityCheck {
  tier: 'PROBATION' | 'TIER2' | 'TIER3';
  probationStatus: 'ON_PROBATION' | 'CONFIRMED' | 'NOT_PROBATION';
  tenureMonths: number;
  canApplyEl: boolean;
  maxElDaysPerApplication: number;
  minNoticeDays: number;
  requiresHrOverride: boolean;
  reason?: string;
  info?: string;
}

@Injectable()
export class EarnedLeaveEligibilityService {
  constructor(
    private employees: EmployeesService,
    @InjectModel(LeavePolicyConfig.name) private policyModel: Model<LeavePolicyConfigDocument>,
  ) {}

  async check(employeeId: string): Promise<EligibilityCheck> {
    const emp = await this.employees.findById(employeeId);
    if (!emp) throw new BadRequestException('Employee not found');
    const policy = await this.policyModel.findOne().sort({ version: -1 });
    const now = new Date();
    const joiningDate = new Date((emp as any).joiningDate);
    const tenureMonths = Math.floor(
      (now.getTime() - joiningDate.getTime()) / (30.44 * 86400000),
    );

    // Probation check: use actual confirmation, not default 6 months
    const confirmed = (emp as any).status === 'CONFIRMED' || !!(emp as any).confirmationDate;
    const probationStatus = confirmed ? 'CONFIRMED' : 'NOT_PROBATION';

    // Determine tier
    let tier: EligibilityCheck['tier'];
    let canApplyEl = true;
    let maxElDays = policy?.tier3MaxConsecutiveElDays ?? 30;
    let minNotice = policy?.tier3MinNoticeDays ?? 7;
    let requiresHrOverride = false;
    let reason: string | undefined;

    if (!confirmed) {
      tier = 'PROBATION';
      if (!policy?.probationElAvailable) {
        canApplyEl = false;
        reason = 'EL not available during probation. SL/CL may be used per policy. HR override available for emergencies.';
        requiresHrOverride = true;
      } else {
        maxElDays = policy?.tier2MaxElDaysPerApplication ?? 5;
        minNotice = policy?.tier2MinNoticeDays ?? 14;
      }
    } else if (tenureMonths < (policy?.tenureTier2Months ?? 12)) {
      tier = 'TIER2';
      maxElDays = policy?.tier2MaxElDaysPerApplication ?? 5;
      minNotice = policy?.tier2MinNoticeDays ?? 14;
    } else {
      tier = 'TIER3';
    }

    return {
      tier,
      probationStatus,
      tenureMonths,
      canApplyEl,
      maxElDaysPerApplication: maxElDays,
      minNoticeDays: minNotice,
      requiresHrOverride,
      reason,
    };
  }

  async validateLeaveRequest(params: {
    employeeId: string;
    leaveTypeCode: string;
    startDate: string;
    daysRequested: number;
    isHrOverride: boolean;
    overrideReason?: string;
  }): Promise<{ valid: boolean; message?: string; eligibility: EligibilityCheck }> {
    const eligibility = await this.check(params.employeeId);

    // Only validate EL-type leave
    if (params.leaveTypeCode !== 'PL') {
      return { valid: true, eligibility };
    }

    // Check probation restriction
    if (!eligibility.canApplyEl) {
      if (params.isHrOverride && params.overrideReason && params.overrideReason.length >= 10) {
        return { valid: true, eligibility };
      }
      return { valid: false, message: eligibility.reason, eligibility };
    }

    // Check max days per application
    if (params.daysRequested > eligibility.maxElDaysPerApplication) {
      if (params.isHrOverride && params.overrideReason && params.overrideReason.length >= 10) {
        return { valid: true, eligibility };
      }
      return {
        valid: false,
        message: `Maximum ${eligibility.maxElDaysPerApplication} EL days per application for ${eligibility.tier === 'TIER2' ? 'confirmed < 12 months tenure' : eligibility.tier.toLowerCase()}. Requested: ${params.daysRequested}.`,
        eligibility,
      };
    }

    // Check advance notice
    const startDate = new Date(`${params.startDate}T00:00:00Z`);
    const daysNotice = Math.ceil((startDate.getTime() - Date.now()) / 86400000);
    if (daysNotice < eligibility.minNoticeDays && !params.isHrOverride) {
      return {
        valid: false,
        message: `Minimum ${eligibility.minNoticeDays} days advance notice required. Please apply ${eligibility.minNoticeDays - daysNotice} more days in advance.`,
        eligibility,
      };
    }

    return { valid: true, eligibility };
  }
}
