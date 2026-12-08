import mongoose from 'mongoose';
import { tenantModel } from './plugins/tenant.js';

const { Schema } = mongoose;
const oid = (ref, extra = {}) => ({ type: Schema.Types.ObjectId, ref, ...extra });

const guardianSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    relationship: { type: String, trim: true, maxlength: 50 },
    phone: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true },
    isPrimary: { type: Boolean, default: false },
  },
  { _id: false },
);

export const Student = tenantModel(
  'Student',
  {
    studentNo: { type: String, required: true, immutable: true },
    firstName: { type: String, required: true, trim: true, maxlength: 100 },
    middleName: { type: String, trim: true, maxlength: 100 },
    lastName: { type: String, required: true, trim: true, maxlength: 100 },
    gender: { type: String, enum: ['male', 'female'], required: true },
    dateOfBirth: { type: Date, required: true },
    classId: oid('SchoolClass', { default: null }),
    admissionDate: { type: Date, default: Date.now },
    status: { type: String, enum: ['active', 'transferred', 'graduated', 'suspended', 'withdrawn'], default: 'active' },
    address: { type: String, trim: true, maxlength: 300 },
    guardians: { type: [guardianSchema], default: [] },
  },
  {
    indexes: [
      { keys: { studentNo: 1 }, unique: true },
      { keys: { classId: 1, status: 1 } },
      { keys: { lastName: 1, firstName: 1 } },
    ],
  },
);

export const Staff = tenantModel(
  'Staff',
  {
    staffNo: { type: String, required: true, immutable: true },
    firstName: { type: String, required: true, trim: true, maxlength: 100 },
    lastName: { type: String, required: true, trim: true, maxlength: 100 },
    gender: { type: String, enum: ['male', 'female'] },
    phone: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true },
    jobTitle: { type: String, trim: true, maxlength: 100 },
    hireDate: { type: Date },
    status: { type: String, enum: ['active', 'inactive', 'left'], default: 'active' },
    subjectIds: { type: [oid('Subject')], default: [] },
    userId: oid('User', { default: null }),
  },
  { indexes: [{ keys: { staffNo: 1 }, unique: true }, { keys: { lastName: 1, firstName: 1 } }] },
);
