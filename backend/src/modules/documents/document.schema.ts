import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export const TEMPLATE_TYPES = [
  'LETTER_OF_INTENT',
  'JOINING_LETTER',
  'APPOINTMENT_LETTER',
  'NDA',
  'EMPLOYEE_DECLARATION',
  'POLICY_ACKNOWLEDGEMENT',
  'CONFIRMATION_LETTER',
  'SALARY_REVISION',
  'EXPERIENCE_LETTER',
  'RELIEVING_LETTER',
  'SETTLEMENT_STATEMENT',
  'ASSET_CLEARANCE',
  'RESIGNATION_ACKNOWLEDGEMENT',
] as const;

@Schema({ collection: 'document_templates', timestamps: true })
export class DocumentTemplate {
  @Prop({ required: true, enum: TEMPLATE_TYPES }) type: string;
  @Prop({ required: true }) name: string;
  @Prop({ required: true, default: 1 }) version: number;
  /** Body with {{placeholders}} — editable by HR, rendered at generation time. */
  @Prop({ required: true }) body: string;
  @Prop({ default: true }) active: boolean;
  @Prop() changelog?: string;
}
export type DocumentTemplateDocument = HydratedDocument<DocumentTemplate>;
export const DocumentTemplateSchema = SchemaFactory.createForClass(DocumentTemplate);
DocumentTemplateSchema.index({ type: 1, version: -1 });

@Schema({ collection: 'generated_documents', timestamps: true })
export class GeneratedDocument {
  @Prop() templateId?: string; // absent for direct HR uploads
  @Prop({ required: true }) type: string; // template type or HR_UPLOAD
  @Prop() employeeId?: string;
  @Prop() caseId?: string; // onboarding / offboarding case
  @Prop({ required: true }) title: string;
  @Prop({ required: true }) docxKey: string;
  @Prop({ required: true }) pdfKey: string;
  /** Direct HR upload (single original file) — docxKey/pdfKey mirror fileKey for UI compatibility. */
  @Prop() fileKey?: string;
  @Prop() fileMime?: string;
  @Prop() uploadedByName?: string;
  @Prop() notes?: string;
  @Prop() version?: number;
}
export type GeneratedDocumentDocument = HydratedDocument<GeneratedDocument>;
export const GeneratedDocumentSchema = SchemaFactory.createForClass(GeneratedDocument);
GeneratedDocumentSchema.index({ employeeId: 1, createdAt: -1 });
GeneratedDocumentSchema.index({ caseId: 1 });
