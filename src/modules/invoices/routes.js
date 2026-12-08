import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler.js';
import { guard } from '../../middleware/auth.js';
import { Student } from '../../models/people.js';
import { FeeStructure, Invoice, Payment } from '../../models/finance.js';
import { SchoolSettings } from '../../models/system.js';
import { created, ok } from '../../lib/respond.js';
import { T, assertAllExist } from '../../lib/mongo.js';
import { nextSequence, padded } from '../../lib/sequence.js';
import { isoDate, objectId, pageMeta, paginate } from '../../lib/validators.js';
import { audit } from '../../services/audit.js';

export const mountPath = '/api/v1/invoices';

const STATUSES = ['unpaid', 'partial', 'paid', 'void'];

const generateSchema = z.object({
  feeStructureId: objectId,
  dueDate: isoDate,
  studentIds: z.array(objectId).min(1).max(500).optional(), // default: every active student in the class
  optionalItems: z.array(z.string().trim().max(100)).max(30).optional(), // names of optional items to include
});

const listSchema = z.object({
  studentId: objectId.optional(),
  termId: objectId.optional(),
  classId: objectId.optional(),
  status: z.enum(STATUSES).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const router = Router();

router.param('id', (_req, _res, next, id) =>
  objectId.safeParse(id).success ? next() : next(new AppError(400, 'Invalid id', { code: 'BAD_ID' })),
);

const pick = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));

/**
 * Creates one invoice per student from a fee structure. Safe to re-run: students who already
 * have an invoice for this structure are skipped.
 */
router.post('/generate', guard('invoices:write'), async (req, res) => {
  const { feeStructureId, dueDate, studentIds, optionalItems = [] } = generateSchema.parse(req.body);
  const sid = req.tenant.id;

  const structure = await FeeStructure.findOne({ _id: feeStructureId, schoolId: sid, deletedAt: null }).lean();
  if (!structure) throw new AppError(404, 'Fee structure not found', { code: 'NOT_FOUND' });

  const wanted = new Set(optionalItems.map((n) => n.toLowerCase()));
  const items = structure.items.filter((i) => !i.optional || wanted.has(i.name.toLowerCase()));
  const total = items.reduce((sum, i) => sum + i.amount, 0);
  if (total <= 0) throw new AppError(422, 'The invoice total would be zero', { code: 'ZERO_TOTAL' });

  if (studentIds) await assertAllExist(Student, studentIds, sid, 'students');
  const students = await Student.find({
    schoolId: sid,
    classId: structure.classId,
    status: 'active',
    deletedAt: null,
    ...(studentIds && { _id: T({ $in: studentIds }) }),
  })
    .select('_id')
    .lean();

  const already = await Invoice.find({ schoolId: sid, feeStructureId, studentId: T({ $in: students.map((s) => s._id) }) })
    .select('studentId')
    .lean();
  const skip = new Set(already.map((i) => String(i.studentId)));
  const targets = students.filter((s) => !skip.has(String(s._id)));

  if (targets.length === 0) return ok(res, { created: 0, skipped: students.length });

  const settings = await SchoolSettings.findOne({ schoolId: sid }).select('invoicePrefix').lean();
  const prefix = `${settings?.invoicePrefix ?? 'INV'}-`;
  const last = await nextSequence(sid, 'invoice', targets.length);
  const first = last - targets.length + 1;

  const docs = targets.map((s, i) => ({
    schoolId: sid,
    number: padded(prefix, first + i, 6),
    studentId: s._id,
    classId: structure.classId,
    termId: structure.termId,
    feeStructureId: structure._id,
    items,
    total,
    paid: 0,
    balance: total,
    status: 'unpaid',
    dueDate,
  }));

  await Invoice.insertMany(docs, { ordered: false });
  await audit(req, { action: 'generate', entity: 'invoices', entityId: feeStructureId, changes: { created: docs.length, skipped: skip.size } });
  created(res, { created: docs.length, skipped: skip.size });
});

router.get('/', guard('invoices:read'), async (req, res) => {
  const { page, limit, ...filters } = listSchema.parse(req.query);
  const paging = paginate({ page, limit });
  const filter = { schoolId: req.tenant.id, ...pick(filters) };
  const [items, total] = await Promise.all([
    Invoice.find(filter).sort({ issuedAt: -1, _id: -1 }).skip(paging.skip).limit(paging.limit).lean(),
    Invoice.countDocuments(filter),
  ]);
  ok(res, items, pageMeta({ page: page ?? 1, limit: paging.limit }, total));
});

/** Overdue invoices that still have a balance, largest first. Must be registered before /:id. */
router.get('/defaulters', guard('invoices:read'), async (req, res) => {
  const { page, limit, termId, classId } = listSchema.pick({ page: true, limit: true, termId: true, classId: true }).parse(req.query);
  const paging = paginate({ page, limit });
  const filter = {
    schoolId: req.tenant.id,
    status: T({ $in: ['unpaid', 'partial'] }),
    dueDate: T({ $lt: new Date() }),
    ...pick({ termId, classId }),
  };
  const [items, total] = await Promise.all([
    Invoice.find(filter).sort({ balance: -1, _id: 1 }).skip(paging.skip).limit(paging.limit).lean(),
    Invoice.countDocuments(filter),
  ]);
  ok(res, items, pageMeta({ page: page ?? 1, limit: paging.limit }, total));
});

router.get('/:id', guard('invoices:read'), async (req, res) => {
  const invoice = await Invoice.findOne({ _id: req.params.id, schoolId: req.tenant.id }).lean();
  if (!invoice) throw new AppError(404, 'Invoice not found', { code: 'NOT_FOUND' });
  const payments = await Payment.find({ schoolId: req.tenant.id, invoiceId: invoice._id }).sort({ paidAt: 1 }).lean();
  ok(res, { ...invoice, payments });
});

/** Only an untouched invoice can be voided. Anything with payments must have those payments voided first. */
router.post('/:id/void', guard('finance:void'), async (req, res) => {
  const invoice = await Invoice.findOneAndUpdate(
    { _id: req.params.id, schoolId: req.tenant.id, paid: 0, status: 'unpaid' },
    { $set: { status: 'void', balance: 0 } },
    { returnDocument: 'after', lean: true },
  );
  if (!invoice) throw new AppError(409, 'Only an unpaid invoice with no payments can be voided', { code: 'CANNOT_VOID' });
  await audit(req, { action: 'void', entity: 'invoices', entityId: invoice._id });
  ok(res, invoice);
});

export default router;
