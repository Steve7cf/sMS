import { z } from 'zod';
import { Subject } from '../../models/academic.js';
import { createCrudRouter } from '../../lib/crudRouter.js';

export const mountPath = '/api/v1/subjects';

const createSchema = z.object({
  name: z.string().trim().min(1).max(100),
  code: z.string().trim().min(1).max(20),
  type: z.enum(['core', 'optional']).optional(),
});

export default createCrudRouter({
  resource: 'subjects',
  label: 'Subject',
  Model: Subject,
  createSchema,
  filterSchema: z.object({ type: z.enum(['core', 'optional']).optional() }),
  searchFields: ['name', 'code'],
  sortable: ['createdAt', 'name', 'code'],
  defaultSort: 'name',
});
