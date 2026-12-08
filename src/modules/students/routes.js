import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler.js';
import { guard } from '../../middleware/auth.js';
import { SchoolClass } from '../../models/academic.js';
import { Student } from '../../models/people.js';
import { createCrudRouter } from '../../lib/crudRouter.js';
import { ok } from '../../lib/respond.js';
import { assertAllExist, assertExists, T } from '../../lib/mongo.js';
import { nextSequence, padded } from '../../lib/sequence.js';
import { email, isoDate, longText, objectId, personName, phone } from '../../lib/validators.js';
import { audit } from '../../services/audit.js';

export const mountPath = '/api/v1/students';

const STATUSES = ['active', 'transferred', 'graduated', 'suspended', 'withdrawn'];

const guardianSchema = z.object({
  name: personName,
  relationship: z.string().trim().max(50).optional(),
  phone: phone.optional(),
  email: email.optional(),
  isPrimary: z.boolean().optional(),
});

const createSchema = z.object({
  firstName: personName,
  middleName: personName.optional(),
  lastName: personName,
  gender: z.enum(['male', 'female']),
  dateOfBirth: isoDate,
  classId: objectId,
  admissionDate: isoDate.optional(),
  address: longText.max(300).optional(),
  guardians: z.array(guardianSchema).max(5).optional(),
});
const updateSchema = createSchema.partial().extend({ status: z.enum(STATUSES).optional() });

const promoteSchema = z
  .object({
    fromClassId: objectId,
    toClassId: objectId.optional(),
    graduate: z.boolean().optional(),
    studentIds: z.array(objectId).min(1).max(500).optional(),
  });

export default createCrudRouter({
  resource: 'students',
  label: 'Student',
  Model: Student,
  createSchema,
  updateSchema,
  filterSchema: z.object({
    classId: objectId.optional(),
    status: z.enum(STATUSES).optional(),
    gender: z.enum(['male', 'female']).optional(),
  }),
  searchFields: ['firstName', 'lastName', 'studentNo'],
  sortable: ['createdAt', 'lastName', 'firstName', 'studentNo'],
  defaultSort: 'lastName',
  hooks: {
    async beforeCreate({ req, data }) {
      await assertExists(SchoolClass, data.classId, req.tenant.id, 'Class');
      const seq = await nextSequence(req.tenant.id, 'student');
      return { ...data, studentNo: padded('STU-', seq) };
    },
    async beforeUpdate({ req, data }) {
      await assertExists(SchoolClass, data.classId, req.tenant.id, 'Class');
    },
  },
  extend(router, { baseFilter }) {
    // Move a whole class (or selected students) up a year, or graduate them.
    router.post('/promote', guard('students:write'), async (req, res) => {
      const { fromClassId, toClassId, graduate, studentIds } = promoteSchema.parse(req.body);
      if (Boolean(toClassId) === Boolean(graduate)) {
        throw new AppError(400, 'Provide either toClassId or graduate: true', { code: 'BAD_REQUEST' });
      }

      const sid = req.tenant.id;
      await assertExists(SchoolClass, fromClassId, sid, 'Source class');
      if (toClassId) await assertExists(SchoolClass, toClassId, sid, 'Destination class');
      if (studentIds) await assertAllExist(Student, studentIds, sid, 'students');

      const filter = { ...baseFilter(req), classId: fromClassId, status: 'active', ...(studentIds && { _id: T({ $in: studentIds }) }) };
      const update = toClassId ? { $set: { classId: toClassId } } : { $set: { status: 'graduated' } };
      const result = await Student.updateMany(filter, update);

      await audit(req, { action: toClassId ? 'promote' : 'graduate', entity: 'students', entityId: fromClassId, changes: { toClassId, count: result.modifiedCount } });
      ok(res, { matched: result.matchedCount, modified: result.modifiedCount });
    });
  },
});
