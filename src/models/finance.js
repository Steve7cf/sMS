import mongoose from 'mongoose';
import { tenantModel } from './plugins/tenant.js';

const { Schema } = mongoose;
const oid = (ref, extra = {}) => ({ type: Schema.Types.ObjectId, ref, ...extra });

const itemSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    amount: { type: Number, required: true, min: 0 },
    optional: { type: Boolean, default: false },
  },
  { _id: false },
);

export const FeeStructure = tenantModel(
  'FeeStructure',
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    termId: oid('Term', { required: true }),
    classId: oid('SchoolClass', { required: true }),
    items: { type: [itemSchema], required: true },
    total: { type: Number, default: 0 }, // sum of non-optional items, computed server-side
  },
  { indexes: [{ keys: { termId: 1, classId: 1, name: 1 }, unique: true }] },
);

// Financial records are never deleted: invoices and payments are voided instead.
export const Invoice = tenantModel(
  'Invoice',
  {
    number: { type: String, required: true, immutable: true },
    studentId: oid('Student', { required: true }),
    classId: oid('SchoolClass', { required: true }),
    termId: oid('Term', { required: true }),
    feeStructureId: oid('FeeStructure', { required: true }),
    items: { type: [itemSchema], default: [] },
    total: { type: Number, required: true, min: 0 },
    paid: { type: Number, default: 0, min: 0 },
    balance: { type: Number, required: true, min: 0 },
    status: { type: String, enum: ['unpaid', 'partial', 'paid', 'void'], default: 'unpaid' },
    dueDate: { type: Date },
    issuedAt: { type: Date, default: Date.now },
  },
  {
    softDelete: false,
    indexes: [
      { keys: { number: 1 }, unique: true },
      { keys: { studentId: 1, feeStructureId: 1 }, unique: true },
      { keys: { status: 1, dueDate: 1 } },
      { keys: { termId: 1, classId: 1 } },
    ],
  },
);

export const Payment = tenantModel(
  'Payment',
  {
    receiptNo: { type: String, required: true, immutable: true },
    invoiceId: oid('Invoice', { required: true }),
    studentId: oid('Student', { required: true }),
    amount: { type: Number, required: true, min: 1 },
    method: { type: String, enum: ['cash', 'mobile_money', 'bank', 'card'], required: true },
    reference: { type: String, trim: true, maxlength: 100 },
    paidAt: { type: Date, default: Date.now },
    receivedBy: oid('User'),
    status: { type: String, enum: ['valid', 'void'], default: 'valid' },
    voidedAt: { type: Date, default: null },
  },
  {
    softDelete: false,
    indexes: [{ keys: { receiptNo: 1 }, unique: true }, { keys: { invoiceId: 1 } }, { keys: { paidAt: -1 } }],
  },
);
