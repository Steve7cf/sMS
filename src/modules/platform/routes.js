import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler.js';
import { platformGuard } from '../../middleware/auth.js';
import { SUBDOMAIN_RE, tenantCache } from '../../middleware/tenant.js';
import { School } from '../../models/School.js';
import { PRESETS } from '../../presets/index.js';
import { provisionSchool } from '../../services/schools.js';
import { audit } from '../../services/audit.js';
import { created, ok } from '../../lib/respond.js';
import { escapeRegex, stripUndefined } from '../../lib/mongo.js';
import { email, listQuery, objectId, pageMeta, paginate, password, personName } from '../../lib/validators.js';

export const mountPath = '/api/v1/platform';
export const scope = 'platform';

const createSchema = z.object({
  name: z.string().trim().min(2).max(150),
  subdomain: z.string().trim().toLowerCase().regex(SUBDOMAIN_RE, 'Use lowercase letters, numbers and hyphens'),
  plan: z.string().trim().max(50).optional(),
  features: z.array(z.string().trim().max(50)).max(50).optional(),
  preset: z.enum(Object.keys(PRESETS)).optional(),
  admin: z.object({ name: personName, email, password }),
});

const updateSchema = z.object({
  name: z.string().trim().min(2).max(150).optional(),
  plan: z.string().trim().max(50).optional(),
  features: z.array(z.string().trim().max(50)).max(50).optional(),
  status: z.enum(['active', 'suspended']).optional(),
});

const querySchema = listQuery.extend({ status: z.enum(['active', 'suspended']).optional() });

const router = Router();
router.use(platformGuard);

router.param('id', (_req, _res, next, id) =>
  objectId.safeParse(id).success ? next() : next(new AppError(400, 'Invalid id', { code: 'BAD_ID' })),
);

router.get('/schools', async (req, res) => {
  const { page, limit, q, status } = querySchema.parse(req.query);
  const paging = paginate({ page, limit });
  const filter = stripUndefined({
    status,
    ...(q && { $or: [{ name: new RegExp(escapeRegex(q), 'i') }, { subdomain: new RegExp(`^${escapeRegex(q)}`, 'i') }] }),
  });

  const [items, total] = await Promise.all([
    School.find(filter).sort({ createdAt: -1 }).skip(paging.skip).limit(paging.limit).lean(),
    School.countDocuments(filter),
  ]);
  ok(res, items, pageMeta({ page: page ?? 1, limit: paging.limit }, total));
});

router.post('/schools', async (req, res) => {
  const data = createSchema.parse(req.body);
  const school = await provisionSchool({ ...data, preset: data.preset ?? 'blank' });
  await audit(req, { action: 'create', entity: 'school', entityId: school._id, changes: { name: data.name, subdomain: data.subdomain } });
  created(res, school);
});

router.get('/schools/:id', async (req, res) => {
  const school = await School.findById(req.params.id).lean();
  if (!school) throw new AppError(404, 'School not found', { code: 'NOT_FOUND' });
  ok(res, school);
});

router.patch('/schools/:id', async (req, res) => {
  const data = updateSchema.parse(req.body);
  if (Object.keys(data).length === 0) throw new AppError(400, 'No fields to update', { code: 'EMPTY_UPDATE' });

  const school = await School.findByIdAndUpdate(req.params.id, { $set: data }, { returnDocument: 'after', runValidators: true, lean: true });
  if (!school) throw new AppError(404, 'School not found', { code: 'NOT_FOUND' });

  tenantCache.delete(school.subdomain); // suspension/plan changes apply immediately
  await audit(req, { action: 'update', entity: 'school', entityId: school._id, changes: data });
  ok(res, school);
});

export default router;
