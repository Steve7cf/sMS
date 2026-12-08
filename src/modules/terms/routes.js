import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler.js';
import { guard } from '../../middleware/auth.js';
import { AcademicYear, Term } from '../../models/academic.js';
import { createCrudRouter } from '../../lib/crudRouter.js';
import { ok } from '../../lib/respond.js';
import { assertExists, T } from '../../lib/mongo.js';
import { isoDate, objectId } from '../../lib/validators.js';
import { audit } from '../../services/audit.js';

export const mountPath = '/api/v1/terms';

const createSchema = z.object({
  academicYearId: objectId,
  name: z.string().trim().min(1).max(50),
  startDate: isoDate,
  endDate: isoDate,
});

const validate = async ({ req, data }) => {
  if (data.startDate && data.endDate && data.endDate <= data.startDate) {
    throw new AppError(422, 'endDate must be after startDate', { code: 'INVALID_DATES' });
  }
  await assertExists(AcademicYear, data.academicYearId, req.tenant.id, 'Academic year');
};

export default createCrudRouter({
  resource: 'terms',
  label: 'Term',
  Model: Term,
  createSchema,
  filterSchema: z.object({ academicYearId: objectId.optional() }),
  sortable: ['createdAt', 'startDate', 'name'],
  defaultSort: 'startDate',
  hooks: { beforeCreate: validate, beforeUpdate: validate },
  extend(router, { baseFilter }) {
    router.post('/:id/set-current', guard('terms:write'), async (req, res) => {
      const term = await Term.findOne({ _id: req.params.id, ...baseFilter(req) }).lean();
      if (!term) throw new AppError(404, 'Term not found', { code: 'NOT_FOUND' });

      await Term.updateMany({ ...baseFilter(req), _id: T({ $ne: term._id }) }, { $set: { isCurrent: false } });
      const updated = await Term.findOneAndUpdate({ _id: term._id, ...baseFilter(req) }, { $set: { isCurrent: true } }, { returnDocument: 'after', lean: true });
      await audit(req, { action: 'set-current', entity: 'terms', entityId: term._id });
      ok(res, updated);
    });
  },
});
