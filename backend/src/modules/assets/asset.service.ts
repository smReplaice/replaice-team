import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Asset, AssetDocument, AssetHandover, AssetHandoverDocument } from './asset.schema';
import { EmployeesService } from '../employees/employees.service';
import { AuditService } from '../audit/audit.service';
import { EmailQueueService } from '../notification/email-queue.service';
import { AuthUser } from '../../common/constants';

@Injectable()
export class AssetService {
  constructor(
    @InjectModel(Asset.name) private assets: Model<AssetDocument>,
    @InjectModel(AssetHandover.name) private handovers: Model<AssetHandoverDocument>,
    private employees: EmployeesService,
    private audit: AuditService,
    private queue: EmailQueueService,
  ) {}

  private async genTag(): Promise<string> {
    const count = await this.assets.countDocuments();
    return `AST-${String(count + 1).padStart(4, '0')}`;
  }

  async create(user: AuthUser, dto: any) {
    if (!user.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN', 'MANAGER'].includes(r))) {
      throw new ForbiddenException('HR, directors and managers can create assets');
    }
    const asset = await this.assets.create({ ...dto, assetTag: dto.assetTag || await this.genTag() });
    await this.audit.log({ actorId: user.userId, action: 'ASSET.CREATED', entity: 'assets', entityId: String(asset._id), after: { name: dto.name, type: dto.type } });
    return asset;
  }

  async list(filter: { type?: string; status?: string; assignedTo?: string }) {
    const q: any = {};
    if (filter.type) q.type = filter.type;
    if (filter.status) q.status = filter.status;
    if (filter.assignedTo) q.assignedToEmployeeId = filter.assignedTo;
    const rows = await this.assets.find(q).sort({ createdAt: -1 }).limit(300).lean();
    const empIds = [...new Set(rows.map((r: any) => r.assignedToEmployeeId).filter(Boolean))];
    const emps = empIds.length ? await this.employees.findByIds(empIds) : [];
    return rows.map((r: any) => ({
      ...r, id: String(r._id),
      assignedToName: emps.find((e: any) => String(e._id) === String(r.assignedToEmployeeId))?.fullName || null,
    }));
  }

  async get(id: string) {
    const doc = await this.assets.findById(id).lean();
    if (!doc) throw new NotFoundException('Asset not found');
    const handoverRows = await this.handovers.find({ assetId: id }).sort({ createdAt: -1 }).limit(20).lean();
    const emp = doc.assignedToEmployeeId ? await this.employees.findById(doc.assignedToEmployeeId).catch(() => null) : null;
    return { ...doc, id: String(doc._id), assignedToName: emp?.fullName || null, handovers: handoverRows };
  }

  async update(user: AuthUser, id: string, patch: any) {
    if (!user.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN', 'MANAGER'].includes(r))) throw new ForbiddenException();
    const doc = await this.assets.findByIdAndUpdate(id, { $set: patch }, { new: true });
    if (!doc) throw new NotFoundException('Asset not found');
    await this.audit.log({ actorId: user.userId, action: 'ASSET.UPDATED', entity: 'assets', entityId: id, after: patch });
    return doc;
  }

  /** Assign an asset to an employee with handover record + acknowledgment requirement. */
  async assign(user: AuthUser, assetId: string, dto: { employeeId: string; notes?: string }) {
    if (!user.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN', 'MANAGER'].includes(r))) throw new ForbiddenException();
    const asset = await this.assets.findById(assetId);
    if (!asset) throw new NotFoundException('Asset not found');
    if (asset.status === 'ASSIGNED') throw new BadRequestException(`Already assigned — return it first`);
    const emp = await this.employees.findById(dto.employeeId);
    if (emp.status === 'EXITED') throw new BadRequestException('Cannot assign to exited employee');

    asset.status = 'ASSIGNED';
    asset.assignedToEmployeeId = dto.employeeId;
    asset.assignedAt = new Date();
    asset.returnedAt = undefined;
    await asset.save();

    await this.handovers.create({
      assetId, employeeId: dto.employeeId, action: 'ASSIGN',
      performedByUserId: user.userId, notes: dto.notes, condition: 'ISSUED',
    });
    // notify employee to acknowledge
    if (emp.userId) {
      await this.queue.emit('asset.assigned', String(asset._id), [
        {
          kind: 'inApp', userId: emp.userId,
          title: `💻 Asset assigned: ${asset.name}`,
          message: `Please acknowledge receipt of ${asset.name}${asset.serialNumber ? ` (S/N: ${asset.serialNumber})` : ''}`,
          category: 'HR_UPDATES', actionUrl: '/my-assets',
          relatedEntityType: 'asset', relatedEntityId: String(asset._id),
        },
      ]);
    }
    await this.audit.log({ actorId: user.userId, action: 'ASSET.ASSIGNED', entity: 'assets', entityId: assetId, after: { employeeId: dto.employeeId } });
    return asset;
  }

  async returnAsset(user: AuthUser, assetId: string, dto: { condition?: string; notes?: string }) {
    if (!user.roles.some((r) => ['HR_ADMIN', 'SUPER_ADMIN', 'MANAGER'].includes(r))) throw new ForbiddenException();
    const asset = await this.assets.findById(assetId);
    if (!asset) throw new NotFoundException('Asset not found');
    if (asset.status !== 'ASSIGNED') throw new BadRequestException('Asset is not currently assigned');

    const empId = asset.assignedToEmployeeId;
    asset.status = dto.condition === 'DAMAGED' ? 'REPAIR' : 'IN_STOCK';
    asset.returnedAt = new Date();
    asset.returnCondition = dto.condition;
    asset.assignedToEmployeeId = undefined;
    await asset.save();

    await this.handovers.create({
      assetId, employeeId: empId!, action: 'RETURN',
      performedByUserId: user.userId, condition: dto.condition, notes: dto.notes,
    });
    await this.audit.log({ actorId: user.userId, action: 'ASSET.RETURNED', entity: 'assets', entityId: assetId, after: { condition: dto.condition } });
    return asset;
  }

  /** Employee acknowledges receipt of an assigned asset. */
  async acknowledge(user: AuthUser, assetId: string, signatureName: string) {
    const asset = await this.assets.findById(assetId);
    if (!asset) throw new NotFoundException('Asset not found');
    if (String(asset.assignedToEmployeeId) !== user.employeeId) throw new ForbiddenException('Not your asset');
    const ho = await this.handovers.findOne({ assetId, employeeId: user.employeeId, action: 'ASSIGN' }).sort({ createdAt: -1 });
    if (!ho) throw new NotFoundException('No assignment to acknowledge');
    if (ho.acknowledgedAt) throw new BadRequestException('Already acknowledged');
    ho.acknowledgedByEmployeeId = user.employeeId;
    ho.acknowledgedAt = new Date();
    ho.signatureName = signatureName;
    await ho.save();
    await this.audit.log({ actorId: user.userId, action: 'ASSET.ACKNOWLEDGED', entity: 'assets', entityId: assetId, after: { signatureName } });
    return ho;
  }

  /** Employee's own assets + pending acknowledgments. */
  async myAssets(user: AuthUser) {
    if (!user.employeeId) return { assigned: [], pendingAck: [] };
    const assets = await this.assets.find({ assignedToEmployeeId: user.employeeId }).lean();
    const acks = await this.handovers.find({
      employeeId: user.employeeId, action: 'ASSIGN', acknowledgedAt: { $exists: false },
    }).lean();
    const pendingAssetIds = acks.map((a: any) => String(a.assetId));
    return {
      assigned: assets.map((a: any) => ({
        ...a, id: String(a._id),
        pendingAck: pendingAssetIds.includes(String(a._id)),
      })),
      pendingAck: pendingAssetIds.length,
    };
  }

  async dashboardStats() {
    const [byType, byStatus] = await Promise.all([
      this.assets.aggregate([{ $group: { _id: '$type', count: { $sum: 1 } } }]),
      this.assets.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    ]);
    const expiringSoon = await this.assets.countDocuments({
      warrantyExpiry: { $gte: new Date().toISOString().slice(0, 10), $lte: new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10) },
    });
    return { byType, byStatus, expiringSoon };
  }
}
