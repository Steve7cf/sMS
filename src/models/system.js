import mongoose from 'mongoose';
import { ACCENT_IDS } from '../config/accents.js';
import { ROLES } from '../config/constants.js';
import { tenantModel } from './plugins/tenant.js';

const { Schema } = mongoose;
const oid = (ref, extra = {}) => ({ type: Schema.Types.ObjectId, ref, ...extra });

const accountFields = {
  name: { type: String, required: true, trim: true, maxlength: 120 },
  email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
  passwordHash: { type: String, required: true, select: false },
  status: { type: String, enum: ['active', 'inactive'], default: 'active' },
  failedLogins: { type: Number, default: 0 },
  lockUntil: { type: Date, default: null },
  lastLoginAt: { type: Date, default: null },
};

/** Platform operators (super admins). Not tenant-scoped. */
const platformSchema = new Schema(
  { ...accountFields, email: { ...accountFields.email, unique: true } },
  { timestamps: true, versionKey: false },
);
export const PlatformAdmin = mongoose.models.PlatformAdmin ?? mongoose.model('PlatformAdmin', platformSchema);

export const User = tenantModel(
  'User',
  {
    ...accountFields,
    phone: { type: String, trim: true },
    role: { type: String, enum: ROLES, required: true },
    mustChangePassword: { type: Boolean, default: false },
  },
  { indexes: [{ keys: { email: 1 }, unique: true }, { keys: { role: 1, status: 1 } }] },
);

export const SchoolSettings = tenantModel(
  'SchoolSettings',
  {
    displayName: { type: String, trim: true, maxlength: 150 },
    motto: { type: String, trim: true, maxlength: 200 },
    logoUrl: { type: String, trim: true, maxlength: 500 },
    address: { type: String, trim: true, maxlength: 300 },
    phone: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true },
    currency: { type: String, default: 'TZS', uppercase: true, maxlength: 3 },
    locale: { type: String, default: 'en' },
    timezone: { type: String, default: 'Africa/Dar_es_Salaam' },
    invoicePrefix: { type: String, default: 'INV', uppercase: true, maxlength: 10 },
    receiptPrefix: { type: String, default: 'RCT', uppercase: true, maxlength: 10 },
    accent: { type: String, enum: ACCENT_IDS, default: 'blue' },
  },
  { softDelete: false, indexes: [{ keys: {}, unique: true }] },
);

export const Announcement = tenantModel(
  'Announcement',
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    body: { type: String, required: true, trim: true, maxlength: 5000 },
    audience: { type: [{ type: String, enum: ROLES }], default: [] }, // empty = everyone
    pinned: { type: Boolean, default: false },
    publishAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, default: null },
    createdBy: oid('User'),
  },
  { indexes: [{ keys: { publishAt: -1 } }] },
);

export const AuditLog = tenantModel(
  'AuditLog',
  {
    userId: oid('User'),
    role: String,
    action: { type: String, required: true },
    entity: { type: String, required: true },
    entityId: Schema.Types.Mixed,
    changes: Schema.Types.Mixed,
    requestId: String,
    ip: String,
  },
  { softDelete: false, indexes: [{ keys: { createdAt: -1 } }, { keys: { entity: 1, entityId: 1 } }] },
);

export const Counter = tenantModel(
  'Counter',
  { key: { type: String, required: true }, seq: { type: Number, default: 0 } },
  { softDelete: false, indexes: [{ keys: { key: 1 }, unique: true }] },
);
