import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler.js';
import { guard } from '../../middleware/auth.js';
import { GradingScale, } from '../../models/assessment.js';
import { createCrudRouter } from '../../lib/crudRouter.js';
import { ok } from '../../lib/respond.js';
import { T } from '../../lib/mongo.js';
import { validateBoundaries } from '../../services/grading.js';
import { audit } from '../../services/audit.js';

export const mountPath = '/api/v1/grading-scales';

const boundary = z.object({
  min: z.number().min(0).max(100),
  grade: z.string().trim().min(1).max(5),
  points: z.number().min(0).max(100).optional(),
  remark: z.string().trim().max(100).optional(),
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(100),
  passMark: z.number().min(0).max(100).optional(),
  boundaries: z.array(boundary).min(2).max(20),
});

const checkBoundaries = ({ data }) => {
  if (data.boundaries) validateBoundaries(data.boundaries);
};

export default createCrudRouter({
  resource: 'grading-scales',
  label: 'Grading scale',
  Model: GradingScale,
  createSchema,
  sortable: ['createdAt', 'name'],
  defaultSort: 'name',
  hooks: { beforeCreate: checkBoundaries, beforeUpdate: checkBoundaries },
  extend(router, { baseFilter }) {
    router.post('/:id/set-default', guard('grading-scales:write'), async (req, res) => {
      const scale = await GradingScale.findOne({ _id: req.params.id, ...baseFilter(req) }).lean();
      if (!scale) throw new AppError(404, 'Grading scale not found', { code: 'NOT_FOUND' });

      await GradingScale.updateMany({ ...baseFilter(req), _id: T({ $ne: scale._id }) }, { $set: { isDefault: false } });
      const updated = await GradingScale.findOneAndUpdate({ _id: scale._id, ...baseFilter(req) }, { $set: { isDefault: true } }, { returnDocument: 'after', lean: true });
      await audit(req, { action: 'set-default', entity: 'grading-scales', entityId: scale._id });
      ok(res, updated);
    });
  },
});
