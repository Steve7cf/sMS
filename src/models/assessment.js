import mongoose from 'mongoose';
import { tenantModel } from './plugins/tenant.js';

const { Schema } = mongoose;
const oid = (ref, extra = {}) => ({ type: Schema.Types.ObjectId, ref, ...extra });

export const Attendance = tenantModel(
  'Attendance',
  {
    classId: oid('SchoolClass', { required: true }),
    studentId: oid('Student', { required: true }),
    date: { type: Date, required: true }, // UTC midnight of the school day
    status: { type: String, enum: ['present', 'absent', 'late', 'excused'], required: true },
    note: { type: String, trim: true, maxlength: 300 },
    markedBy: oid('User'),
  },
  {
    softDelete: false,
    indexes: [{ keys: { studentId: 1, date: 1 }, unique: true }, { keys: { classId: 1, date: 1 } }],
  },
);

const boundarySchema = new Schema(
  {
    min: { type: Number, required: true, min: 0, max: 100 },
    grade: { type: String, required: true, trim: true, maxlength: 5 },
    points: { type: Number, default: 0 },
    remark: { type: String, trim: true, maxlength: 100 },
  },
  { _id: false },
);

export const GradingScale = tenantModel(
  'GradingScale',
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    passMark: { type: Number, default: 40, min: 0, max: 100 },
    boundaries: { type: [boundarySchema], required: true },
    isDefault: { type: Boolean, default: false },
  },
  { indexes: [{ keys: { name: 1 }, unique: true }] },
);

export const Exam = tenantModel(
  'Exam',
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    termId: oid('Term', { required: true }),
    classId: oid('SchoolClass', { required: true }),
    type: { type: String, enum: ['test', 'midterm', 'final', 'mock', 'other'], default: 'test' },
    maxMarks: { type: Number, default: 100, min: 1, max: 1000 },
    weight: { type: Number, default: 100, min: 0, max: 100 },
    date: { type: Date },
    gradingScaleId: oid('GradingScale', { default: null }),
    published: { type: Boolean, default: false },
  },
  { indexes: [{ keys: { termId: 1, classId: 1 } }] },
);

export const Result = tenantModel(
  'Result',
  {
    examId: oid('Exam', { required: true }),
    classId: oid('SchoolClass', { required: true }),
    studentId: oid('Student', { required: true }),
    subjectId: oid('Subject', { required: true }),
    marks: { type: Number, default: null },
    absent: { type: Boolean, default: false },
    percentage: { type: Number, default: null },
    grade: { type: String, default: null },
    points: { type: Number, default: null },
    enteredBy: oid('User'),
  },
  {
    softDelete: false,
    indexes: [
      { keys: { examId: 1, studentId: 1, subjectId: 1 }, unique: true },
      { keys: { examId: 1, classId: 1 } },
      { keys: { studentId: 1 } },
    ],
  },
);
