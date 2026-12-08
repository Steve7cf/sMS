import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler.js';
import { guard } from '../../middleware/auth.js';
import { SchoolClass, Term } from '../../models/academic.js';
import { Exam, GradingScale, Result } from '../../models/assessment.js';
import { createCrudRouter } from '../../lib/crudRouter.js';
import { ok } from '../../lib/respond.js';
import { assertExists } from '../../lib/mongo.js';
import { isoDate, objectId } from '../../lib/validators.js';
import { audit } from '../../services/audit.js';

export const mountPath = '/api/v1/exams';

const TYPES = ['test', 'midterm', 'final', 'mock', 'other'];

const createSchema = z.object({
  name: z.string().trim().min(1).max(100),
  termId: objectId,
  classId: objectId,
  type: z.enum(TYPES).optional(),
  maxMarks: z.number().min(1).max(1000).optional(),
  weight: z.number().min(0).max(100).optional(),
  date: isoDate.optional(),
  gradingScaleId: objectId.optional(),
});

async function checkRefs({ req, data }) {
  const sid = req.tenant.id;
  await Promise.all([
    assertExists(Term, data.termId, sid, 'Term'),
    assertExists(SchoolClass, data.classId, sid, 'Class'),
    assertExists(GradingScale, data.gradingScaleId, sid, 'Grading scale'),
  ]);
}

export default createCrudRouter({
  resource: 'exams',
  label: 'Exam',
  Model: Exam,
  createSchema,
  filterSchema: z.object({
    termId: objectId.optional(),
    classId: objectId.optional(),
    type: z.enum(TYPES).optional(),
    published: z.enum(['true', 'false']).optional(),
  }),
  searchFields: ['name'],
  sortable: ['createdAt', 'date', 'name'],
  defaultSort: '-createdAt',
  hooks: {
    beforeCreate: checkRefs,
    async beforeUpdate({ req, data, id }) {
      await checkRefs({ req, data });
      // Grades were computed against the old maximum, so don't allow it to change under existing marks.
      if (data.maxMarks !== undefined || data.gradingScaleId !== undefined || data.classId !== undefined) {
        const hasResults = await Result.exists({ schoolId: req.tenant.id, examId: id });
        if (hasResults) {
          throw new AppError(409, 'Marks already exist for this exam, so maxMarks, class and grading scale are locked', { code: 'EXAM_LOCKED' });
        }
      }
    },
    async beforeDelete({ req, id }) {
      if (await Result.exists({ schoolId: req.tenant.id, examId: id })) {
        throw new AppError(409, 'This exam has results and cannot be deleted', { code: 'IN_USE' });
      }
    },
  },
  extend(router, { baseFilter }) {
    const setPublished = (published) => async (req, res) => {
      const exam = await Exam.findOneAndUpdate({ _id: req.params.id, ...baseFilter(req) }, { $set: { published } }, { returnDocument: 'after', lean: true });
      if (!exam) throw new AppError(404, 'Exam not found', { code: 'NOT_FOUND' });
      await audit(req, { action: published ? 'publish' : 'unpublish', entity: 'exams', entityId: exam._id });
      ok(res, exam);
    };
    router.post('/:id/publish', guard('exams:write'), setPublished(true));
    router.post('/:id/unpublish', guard('exams:write'), setPublished(false));
  },
});
