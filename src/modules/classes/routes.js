import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler.js';
import { SchoolClass } from '../../models/academic.js';
import { Staff, Student } from '../../models/people.js';
import { createCrudRouter } from '../../lib/crudRouter.js';
import { assertExists } from '../../lib/mongo.js';
import { objectId } from '../../lib/validators.js';

export const mountPath = '/api/v1/classes';

const createSchema = z.object({
  name: z.string().trim().min(1).max(50),
  stream: z.string().trim().min(1).max(20).optional(),
  level: z.number().int().min(0).max(30).optional(),
  capacity: z.number().int().min(1).max(500).optional(),
  classTeacherId: objectId.optional(),
});

const checkTeacher = ({ req, data }) => assertExists(Staff, data.classTeacherId, req.tenant.id, 'Class teacher');

export default createCrudRouter({
  resource: 'classes',
  label: 'Class',
  Model: SchoolClass,
  createSchema,
  searchFields: ['name'],
  sortable: ['createdAt', 'name', 'level'],
  defaultSort: 'level',
  hooks: {
    beforeCreate: checkTeacher,
    beforeUpdate: checkTeacher,
    async beforeDelete({ req, id }) {
      const inUse = await Student.exists({ schoolId: req.tenant.id, classId: id, deletedAt: null, status: 'active' });
      if (inUse) throw new AppError(409, 'This class still has active students. Move them first.', { code: 'IN_USE' });
    },
  },
});
