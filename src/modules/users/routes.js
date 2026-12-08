import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler.js';
import { guard, invalidateAccount } from '../../middleware/auth.js';
import { ROLES } from '../../config/constants.js';
import { User } from '../../models/system.js';
import { hashPassword } from '../../lib/passwords.js';
import { created, ok } from '../../lib/respond.js';
import { prefixRegex, stripUndefined } from '../../lib/mongo.js';
import { email, listQuery, objectId, pageMeta, paginate, password, personName, phone } from '../../lib/validators.js';
import { audit } from '../../services/audit.js';

export const mountPath = '/api/v1/users';

const createSchema = z.object({
  name: personName,
  email,
  phone: phone.optional(),
  role: z.enum(ROLES),
  password,
});
const updateSchema = z.object({
  name: personName.optional(),
  phone: phone.optional(),
  role: z.enum(ROLES).optional(),
  status: z.enum(['active', 'inactive']).optional(),
});
const resetSchema = z.object({ password });
const querySchema = listQuery.extend({ role: z.enum(ROLES).optional(), status: z.enum(['active', 'inactive']).optional() });

const router = Router();
const base = (req) => ({ schoolId: req.tenant.id, deletedAt: null });

router.param('id', (_req, _res, next, id) =>
  objectId.safeParse(id).success ? next() : next(new AppError(400, 'Invalid id', { code: 'BAD_ID' })),
);

router.get('/', guard('users:read'), async (req, res) => {
  const { page, limit, q, role, status } = querySchema.parse(req.query);
  const paging = paginate({ page, limit });
  const filter = {
    ...base(req),
    ...stripUndefined({ role, status }),
    ...(q && { $or: [{ name: prefixRegex(q) }, { email: prefixRegex(q) }] }),
  };
  const [items, total] = await Promise.all([
    User.find(filter).sort({ name: 1 }).skip(paging.skip).limit(paging.limit).lean(),
    User.countDocuments(filter),
  ]);
  ok(res, items, pageMeta({ page: page ?? 1, limit: paging.limit }, total));
});

router.post('/', guard('users:write'), async (req, res) => {
  const { password: plain, ...data } = createSchema.parse(req.body);
  const user = await User.create({
    ...data,
    schoolId: req.tenant.id,
    passwordHash: await hashPassword(plain),
    mustChangePassword: true,
  });
  await audit(req, { action: 'create', entity: 'users', entityId: user._id, changes: data });
  const { passwordHash, ...safe } = user.toObject();
  created(res, safe);
});

router.patch('/:id', guard('users:write'), async (req, res) => {
  const data = updateSchema.parse(req.body);
  if (Object.keys(data).length === 0) throw new AppError(400, 'No fields to update', { code: 'EMPTY_UPDATE' });
  if (req.params.id === req.user.id && (data.role || data.status)) {
    throw new AppError(409, 'You cannot change your own role or status', { code: 'SELF_CHANGE' });
  }

  const filter = { _id: req.params.id, ...base(req) };
  const { matchedCount } = await User.updateOne(filter, { $set: data }, { runValidators: true });
  if (!matchedCount) throw new AppError(404, 'User not found', { code: 'NOT_FOUND' });
  const user = await User.findOne(filter).lean();

  invalidateAccount('school', user._id); // role/status changes apply immediately
  await audit(req, { action: 'update', entity: 'users', entityId: user._id, changes: data });
  ok(res, user);
});

router.post('/:id/reset-password', guard('users:write'), async (req, res) => {
  const { password: plain } = resetSchema.parse(req.body);
  const { matchedCount } = await User.updateOne(
    { _id: req.params.id, ...base(req) },
    { $set: { passwordHash: await hashPassword(plain), mustChangePassword: true, failedLogins: 0, lockUntil: null } },
  );
  if (!matchedCount) throw new AppError(404, 'User not found', { code: 'NOT_FOUND' });
  const user = { _id: req.params.id };
  await audit(req, { action: 'reset-password', entity: 'users', entityId: user._id });
  ok(res, { reset: true });
});

export default router;
