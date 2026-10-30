import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Department, DepartmentDocument, OfficeLocation, OfficeLocationDocument } from './organization.schema';

@Injectable()
export class DepartmentsService {
  constructor(
    @InjectModel(Department.name) private dept: Model<DepartmentDocument>,
    @InjectModel(OfficeLocation.name) private loc: Model<OfficeLocationDocument>,
  ) {}

  async listDepartments() {
    const rows = await this.dept.find().sort({ name: 1 }).lean();
    return rows.map((r: any) => ({ ...r, id: String(r._id) }));
  }

  async createDepartment(data: Partial<Department>) {
    return this.dept.create(data);
  }

  async updateDepartment(id: string, patch: Partial<Department>) {
    const doc = await this.dept.findByIdAndUpdate(id, { $set: patch }, { new: true });
    if (!doc) throw new NotFoundException('Department not found');
    return doc;
  }

  async listLocations() {
    const rows = await this.loc.find({ active: true }).lean();
    return rows.map((r: any) => ({ ...r, id: String(r._id) }));
  }

  listLocationsWithRanges() {
    return this.loc.find({ active: true }, { name: 1, code: 1, city: 1, ipRanges: 1 }).lean();
  }

  async createLocation(data: Partial<OfficeLocation>) {
    return this.loc.create(data);
  }

  async updateLocation(id: string, patch: Partial<OfficeLocation>) {
    const doc = await this.loc.findByIdAndUpdate(id, { $set: patch }, { new: true });
    if (!doc) throw new NotFoundException('Location not found');
    return doc;
  }

  async locationById(id: string) {
    return this.loc.findById(id).lean();
  }

  async allOfficeRanges(): Promise<{ location: string; ranges: string[] }[]> {
    const locs = await this.listLocationsWithRanges();
    return locs.map((l: any) => ({ location: l.name, ranges: l.ipRanges || [] }));
  }
}
