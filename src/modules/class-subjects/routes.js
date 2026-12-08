import { z } from 'zod';
import { ClassSubject, SchoolClass, Subject } from '../../models/academic.js';
import { Staff } from '../../models/people.js';
import { createCrudRouter } from '../../lib/crudRouter.js';
import { assertExists } from '../../lib/mongo.js';
import { objectId } from '../../lib/validators.js';

export const mountPath = '/api/v1/class-subjects';

/** Which subjects a class takes, and which teacher handles each. */
const createSchema = z.object({
  classId: objectId,
  subjectId: objectId,
  teacherId: objectId.optional(),
});

const validate = async ({ req, data }) => {
  const sid = req.tenant.id;
  await Promise.all([
    assertExists(SchoolClass, data.classId, sid, 'Class'),
    assertExists(Subject, data.subjectId, sid, 'Subject'),
    assertExists(Staff, data.teacherId, sid, 'Teacher'),
  ]);
};

export default createCrudRouter({
  resource: 'class-subjects',
  label: 'Class subject',
  Model: ClassSubject,
  createSchema,
  filterSchema: z.object({ classId: objectId.optional(), subjectId: objectId.optional(), teacherId: objectId.optional() }),
  hooks: { beforeCreate: validate, beforeUpdate: validate },
});
