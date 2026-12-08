import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../middleware/errorHandler.js';
import { guard } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { listQuery, objectId, paginate, pageMeta } from './validators.js';
import { prefixRegex, stripUndefined } from './mongo.js';
import { created, ok } from './respond.js';

const notFound = (label) => new AppError(404, `${label} not found`, { code: 'NOT_FOUND' });

/**
 * Builds a tenant-scoped REST router: GET /, GET /:id, POST /, PATCH /:id, DELETE /:id (soft delete).
 * schoolId always comes from the resolved tenant, never from the request.
 *
 * hooks (all optional, all async-friendly):
 *   buildFilter({ req, filters })        -> extra Mongo filter for the list endpoint
 *   beforeCreate({ req, data })          -> returns the (possibly extended) data to insert
 *   beforeUpdate({ req, data, id })      -> returns the (possibly extended) data to $set
 *   beforeDelete({ req, id })            -> throw to block deletion
 * extend(router, { baseFilter })         -> add custom routes (registered BEFORE /:id so they win)
 */
export function createCrudRouter({
  resource,
  label = resource,
  Model,
  createSchema,
  updateSchema = createSchema.partial(),
  filterSchema = z.object({}),
  searchFields = [],
  sortable = ['createdAt'],
  defaultSort = '-createdAt',
  select,
  readPermission = `${resource}:read`,
  writePermission = `${resource}:write`,
  hooks = {},
  extend,
}) {
  const router = Router();
  const querySchema = listQuery.extend(filterSchema.shape);
  const baseFilter = (req) => ({ schoolId: req.tenant.id, deletedAt: null });

  router.param('id', (_req, _res, next, id) =>
    objectId.safeParse(id).success ? next() : next(new AppError(400, 'Invalid id', { code: 'BAD_ID' })),
  );

  extend?.(router, { baseFilter });

  router.get('/', guard(readPermission), async (req, res) => {
    const { page, limit, sort, q, ...filters } = querySchema.parse(req.query);
    const paging = { ...paginate({ page, limit }) };

    const sortSpec = sort ?? defaultSort;
    const field = sortSpec.replace(/^-/, '');
    if (!sortable.includes(field)) throw new AppError(400, `Cannot sort by "${field}"`, { code: 'BAD_SORT' });
    const dir = sortSpec.startsWith('-') ? -1 : 1;

    const filter = { ...baseFilter(req), ...stripUndefined(filters) };
    const and = [];
    if (q && searchFields.length) and.push({ $or: searchFields.map((f) => ({ [f]: prefixRegex(q) })) });
    if (hooks.buildFilter) {
      const extra = await hooks.buildFilter({ req, filters });
      if (extra && Object.keys(extra).length) and.push(extra);
    }
    if (and.length) filter.$and = and;

    const [items, total] = await Promise.all([
      Model.find(filter, select).sort({ [field]: dir, _id: dir }).skip(paging.skip).limit(paging.limit).lean(),
      Model.countDocuments(filter),
    ]);
    ok(res, items, pageMeta(paging, total));
  });

  router.get('/:id', guard(readPermission), async (req, res) => {
    const doc = await Model.findOne({ _id: req.params.id, ...baseFilter(req) }, select).lean();
    if (!doc) throw notFound(label);
    ok(res, doc);
  });

  router.post('/', guard(writePermission), async (req, res) => {
    let data = createSchema.parse(req.body);
    if (hooks.beforeCreate) data = (await hooks.beforeCreate({ req, data })) ?? data;

    const doc = await Model.create({ ...data, schoolId: req.tenant.id });
    await audit(req, { action: 'create', entity: resource, entityId: doc._id, changes: data });
    created(res, doc.toObject());
  });

  router.patch('/:id', guard(writePermission), async (req, res) => {
    let data = updateSchema.parse(req.body);
    if (Object.keys(data).length === 0) throw new AppError(400, 'No fields to update', { code: 'EMPTY_UPDATE' });
    if (hooks.beforeUpdate) data = (await hooks.beforeUpdate({ req, data, id: req.params.id })) ?? data;

    const doc = await Model.findOneAndUpdate(
      { _id: req.params.id, ...baseFilter(req) },
      { $set: data },
      { returnDocument: 'after', runValidators: true, lean: true },
    );
    if (!doc) throw notFound(label);
    await audit(req, { action: 'update', entity: resource, entityId: doc._id, changes: data });
    ok(res, doc);
  });

  router.delete('/:id', guard(writePermission), async (req, res) => {
    if (hooks.beforeDelete) await hooks.beforeDelete({ req, id: req.params.id });
    const doc = await Model.findOneAndUpdate(
      { _id: req.params.id, ...baseFilter(req) },
      { $set: { deletedAt: new Date() } },
      { returnDocument: 'after', lean: true },
    );
    if (!doc) throw notFound(label);
    await audit(req, { action: 'delete', entity: resource, entityId: doc._id });
    ok(res, { id: String(doc._id), deleted: true });
  });

  return router;
}
