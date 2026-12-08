import mongoose from 'mongoose';
import { tenantModel } from './plugins/tenant.js';

const { Schema } = mongoose;
const oid = (ref, extra = {}) => ({ type: Schema.Types.ObjectId, ref, ...extra });

export const AcademicYear = tenantModel(
  'AcademicYear',
  {
    name: { type: String, required: true, trim: true, maxlength: 50 },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    isCurrent: { type: Boolean, default: false },
  },
  { indexes: [{ keys: { name: 1 }, unique: true }] },
);

export const Term = tenantModel(
  'Term',
  {
    academicYearId: oid('AcademicYear', { required: true }),
    name: { type: String, required: true, trim: true, maxlength: 50 },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    isCurrent: { type: Boolean, default: false },
  },
  { indexes: [{ keys: { academicYearId: 1, name: 1 }, unique: true }] },
);

export const SchoolClass = tenantModel(
  'SchoolClass',
  {
    name: { type: String, required: true, trim: true, maxlength: 50 },
    stream: { type: String, trim: true, maxlength: 20, default: null },
    level: { type: Number, min: 0, max: 30 },
    capacity: { type: Number, min: 1, max: 500 },
    classTeacherId: oid('Staff', { default: null }),
  },
  { indexes: [{ keys: { name: 1, stream: 1 }, unique: true }] },
);

export const Subject = tenantModel(
  'Subject',
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 20 },
    type: { type: String, enum: ['core', 'optional'], default: 'core' },
  },
  { indexes: [{ keys: { code: 1 }, unique: true }] },
);

export const ClassSubject = tenantModel(
  'ClassSubject',
  {
    classId: oid('SchoolClass', { required: true }),
    subjectId: oid('Subject', { required: true }),
    teacherId: oid('Staff', { default: null }),
  },
  { indexes: [{ keys: { classId: 1, subjectId: 1 }, unique: true }, { keys: { teacherId: 1 } }] },
);
