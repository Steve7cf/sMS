import { z } from 'zod';
import { Subject } from '../../models/academic.js';
import { Staff } from '../../models/people.js';
import { createCrudRouter } from '../../lib/crudRouter.js';
import { assertAllExist } from '../../lib/mongo.js';
import { nextSequence, padded } from '../../lib/sequence.js';
import { email, isoDate, objectId, personName, phone } from '../../lib/validators.js';

export const mountPath = '/api/v1/staff';

const STATUSES = ['active', 'inactive', 'left'];

const createSchema = z.object({
  firstName: personName,
  lastName: personName,
  gender: z.enum(['male', 'female']).optional(),
  phone: phone.optional(),
  email: email.optional(),
  jobTitle: z.string().trim().max(100).optional(),
  hireDate: isoDate.optional(),
  subjectIds: z.array(objectId).max(30).optional(),
});
const updateSchema = createSchema.partial().extend({ status: z.enum(STATUSES).optional() });

export default createCrudRouter({
  resource: 'staff',
  label: 'Staff member',
  Model: Staff,
  createSchema,
  updateSchema,
  filterSchema: z.object({ status: z.enum(STATUSES).optional() }),
  searchFields: ['firstName', 'lastName', 'staffNo'],
  sortable: ['createdAt', 'lastName', 'firstName', 'staffNo'],
  defaultSort: 'lastName',
  hooks: {
    async beforeCreate({ req, data }) {
      await assertAllExist(Subject, data.subjectIds ?? [], req.tenant.id, 'subjects');
      const seq = await nextSequence(req.tenant.id, 'staff');
      return { ...data, staffNo: padded('STF-', seq) };
    },
    async beforeUpdate({ req, data }) {
      await assertAllExist(Subject, data.subjectIds ?? [], req.tenant.id, 'subjects');
    },
  },
});
