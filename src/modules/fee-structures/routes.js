import { z } from 'zod';
import { SchoolClass, Term } from '../../models/academic.js';
import { FeeStructure, Invoice } from '../../models/finance.js';
import { AppError } from '../../middleware/errorHandler.js';
import { createCrudRouter } from '../../lib/crudRouter.js';
import { assertExists } from '../../lib/mongo.js';
import { money, objectId } from '../../lib/validators.js';

export const mountPath = '/api/v1/fee-structures';

const item = z.object({ name: z.string().trim().min(1).max(100), amount: money, optional: z.boolean().optional() });

const createSchema = z.object({
  name: z.string().trim().min(1).max(100),
  termId: objectId,
  classId: objectId,
  items: z.array(item).min(1).max(30),
});

/** The total is always computed here from the items; clients cannot set it. */
const withTotal = (items) => items.filter((i) => !i.optional).reduce((sum, i) => sum + i.amount, 0);

async function validate({ req, data, id }) {
  const sid = req.tenant.id;
  await Promise.all([assertExists(Term, data.termId, sid, 'Term'), assertExists(SchoolClass, data.classId, sid, 'Class')]);

  if (data.items) {
    const names = data.items.map((i) => i.name.toLowerCase());
    if (new Set(names).size !== names.length) throw new AppError(422, 'Item names must be unique', { code: 'DUPLICATE_ITEM' });
    if (id && (await Invoice.exists({ schoolId: sid, feeStructureId: id }))) {
      throw new AppError(409, 'Invoices were already generated from this structure, so its items are locked. Create a new structure instead.', { code: 'STRUCTURE_LOCKED' });
    }
    return { ...data, total: withTotal(data.items) };
  }
  return data;
}

export default createCrudRouter({
  resource: 'fee-structures',
  label: 'Fee structure',
  Model: FeeStructure,
  createSchema,
  filterSchema: z.object({ termId: objectId.optional(), classId: objectId.optional() }),
  searchFields: ['name'],
  sortable: ['createdAt', 'name', 'total'],
  hooks: {
    beforeCreate: validate,
    beforeUpdate: validate,
    async beforeDelete({ req, id }) {
      if (await Invoice.exists({ schoolId: req.tenant.id, feeStructureId: id })) {
        throw new AppError(409, 'Invoices exist for this structure and it cannot be deleted', { code: 'IN_USE' });
      }
    },
  },
});
