import { Router } from 'express';
import { z } from 'zod';
import { guard } from '../../middleware/auth.js';
import { AuditLog } from '../../models/system.js';
import { ok } from '../../lib/respond.js';
import { T, stripUndefined } from '../../lib/mongo.js';
import { isoDate, objectId, pageMeta, paginate } from '../../lib/validators.js';

export const mountPath = '/api/v1/audit-logs';

const querySchema = z.object({
  entity: z.string().trim().max(50).optional(),
  entityId: z.string().trim().max(50).optional(),
  userId: objectId.optional(),
  action: z.string().trim().max(50).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const router = Router();

/** Read-only by design: nothing in the API can edit or delete audit entries. */
router.get('/', guard('audit:read'), async (req, res) => {
  const { page, limit, from, to, ...filters } = querySchema.parse(req.query);
  const paging = paginate({ page, limit });
  const filter = { schoolId: req.tenant.id, ...stripUndefined(filters) };
  if (from || to) filter.createdAt = T({ ...(from && { $gte: from }), ...(to && { $lte: to }) });

  const [items, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1, _id: -1 }).skip(paging.skip).limit(paging.limit).lean(),
    AuditLog.countDocuments(filter),
  ]);
  ok(res, items, pageMeta({ page: page ?? 1, limit: paging.limit }, total));
});

export default router;
