import { Router } from 'express';
import { z } from 'zod';
import { guard } from '../../middleware/auth.js';
import { SchoolSettings } from '../../models/system.js';
import { ok } from '../../lib/respond.js';
import { audit } from '../../services/audit.js';
import { AppError } from '../../middleware/errorHandler.js';
import { ACCENT_IDS } from '../../config/accents.js';
import { phone } from '../../lib/validators.js';

export const mountPath = '/api/v1/settings';

const text = (max) => z.string().trim().max(max);
const updateSchema = z.object({
  displayName: text(150).optional(),
  motto: text(200).optional(),
  logoUrl: z.url({ protocol: /^https$/ }).max(500).optional(),
  address: text(300).optional(),
  phone: phone.optional(),
  email: z.string().trim().toLowerCase().pipe(z.email()).optional(),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  locale: z.string().trim().min(2).max(10).optional(),
  timezone: z.string().trim().min(3).max(60).optional(),
  invoicePrefix: z.string().trim().min(1).max(10).toUpperCase().optional(),
  receiptPrefix: z.string().trim().min(1).max(10).toUpperCase().optional(),
  accent: z.enum(ACCENT_IDS).optional(),
});

const router = Router();

router.get('/', guard('settings:read'), async (req, res) => {
  const settings = await SchoolSettings.findOne({ schoolId: req.tenant.id }).lean();
  ok(res, settings ?? {});
});

router.put('/', guard('settings:write'), async (req, res) => {
  const data = updateSchema.parse(req.body);
  if (Object.keys(data).length === 0) throw new AppError(400, 'No fields to update', { code: 'EMPTY_UPDATE' });

  const settings = await SchoolSettings.findOneAndUpdate(
    { schoolId: req.tenant.id },
    { $set: data },
    { returnDocument: 'after', upsert: true, runValidators: true, setDefaultsOnInsert: true, lean: true },
  );
  await audit(req, { action: 'update', entity: 'settings', entityId: settings._id, changes: data });
  ok(res, settings);
});

export default router;
