import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler.js';
import { guard } from '../../middleware/auth.js';
import { AcademicYear } from '../../models/academic.js';
import { createCrudRouter } from '../../lib/crudRouter.js';
import { ok } from '../../lib/respond.js';
import { T } from '../../lib/mongo.js';
import { isoDate } from '../../lib/validators.js';
import { audit } from '../../services/audit.js';

export const mountPath = '/api/v1/academic-years';

const createSchema = z.object({
  name: z.string().trim().min(1).max(50),
  startDate: isoDate,
  endDate: isoDate,
});

const checkDates = ({ data }) => {
  if (data.startDate && data.endDate && data.endDate <= data.startDate) {
    throw new AppError(422, 'endDate must be after startDate', { code: 'INVALID_DATES' });
  }
};

export default createCrudRouter({
  resource: 'academic-years',
  label: 'Academic year',
  Model: AcademicYear,
  createSchema,
  sortable: ['createdAt', 'startDate', 'name'],
  defaultSort: '-startDate',
  hooks: { beforeCreate: checkDates, beforeUpdate: checkDates },
  extend(router, { baseFilter }) {
    router.post('/:id/set-current', guard('academic-years:write'), async (req, res) => {
      const year = await AcademicYear.findOne({ _id: req.params.id, ...baseFilter(req) }).lean();
      if (!year) throw new AppError(404, 'Academic year not found', { code: 'NOT_FOUND' });

      await AcademicYear.updateMany({ ...baseFilter(req), _id: T({ $ne: year._id }) }, { $set: { isCurrent: false } });
      const updated = await AcademicYear.findOneAndUpdate({ _id: year._id, ...baseFilter(req) }, { $set: { isCurrent: true } }, { returnDocument: 'after', lean: true });
      await audit(req, { action: 'set-current', entity: 'academic-years', entityId: year._id });
      ok(res, updated);
    });
  },
});
