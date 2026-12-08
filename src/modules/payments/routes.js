import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler.js';
import { guard } from '../../middleware/auth.js';
import { Invoice, Payment } from '../../models/finance.js';
import { SchoolSettings } from '../../models/system.js';
import { created, ok } from '../../lib/respond.js';
import { T } from '../../lib/mongo.js';
import { nextSequence, padded } from '../../lib/sequence.js';
import { isoDate, objectId, pageMeta, paginate, positiveMoney } from '../../lib/validators.js';
import { audit } from '../../services/audit.js';

export const mountPath = '/api/v1/payments';

const METHODS = ['cash', 'mobile_money', 'bank', 'card'];

const createSchema = z.object({
  invoiceId: objectId,
  amount: positiveMoney,
  method: z.enum(METHODS),
  reference: z.string().trim().max(100).optional(),
  paidAt: isoDate.optional(),
});

const listSchema = z.object({
  invoiceId: objectId.optional(),
  studentId: objectId.optional(),
  method: z.enum(METHODS).optional(),
  status: z.enum(['valid', 'void']).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const router = Router();

router.param('id', (_req, _res, next, id) =>
  objectId.safeParse(id).success ? next() : next(new AppError(400, 'Invalid id', { code: 'BAD_ID' })),
);

/** The status is derived from the balance, and only applied if the balance hasn't moved since (race-safe). */
const settleStatus = (schoolId, invoice) =>
  Invoice.updateOne(
    { _id: invoice._id, schoolId, balance: invoice.balance },
    { $set: { status: invoice.balance === 0 ? 'paid' : invoice.paid === 0 ? 'unpaid' : 'partial' } },
  );

/**
 * Records a payment. The invoice update is a single conditional atomic operation: it only applies if the
 * invoice is open and the payment does not exceed the balance, so two simultaneous payments can never overpay.
 */
router.post('/', guard('payments:write'), async (req, res) => {
  const { invoiceId, amount, method, reference, paidAt } = createSchema.parse(req.body);
  const sid = req.tenant.id;

  const settings = await SchoolSettings.findOne({ schoolId: sid }).select('receiptPrefix').lean();
  const prefix = `${settings?.receiptPrefix ?? 'RCT'}-`;

  const invoice = await Invoice.findOneAndUpdate(
    { _id: invoiceId, schoolId: sid, status: T({ $in: ['unpaid', 'partial'] }), balance: T({ $gte: amount }) },
    { $inc: { paid: amount, balance: -amount } },
    { returnDocument: 'after', lean: true },
  );
  if (!invoice) {
    const existing = await Invoice.findOne({ _id: invoiceId, schoolId: sid }).select('status balance').lean();
    if (!existing) throw new AppError(404, 'Invoice not found', { code: 'NOT_FOUND' });
    if (existing.status === 'void' || existing.status === 'paid') {
      throw new AppError(409, `This invoice is already ${existing.status}`, { code: 'INVOICE_CLOSED' });
    }
    throw new AppError(422, `Amount exceeds the outstanding balance of ${existing.balance}`, { code: 'OVERPAYMENT' });
  }

  // The conditional update above makes this impossible on MongoDB. This is defence in depth for money:
  // if a balance ever goes negative, undo our own change and refuse rather than leave it overpaid.
  if (invoice.balance < 0) {
    await Invoice.updateOne({ _id: invoice._id, schoolId: sid }, { $inc: { paid: -amount, balance: amount } });
    throw new AppError(422, 'Amount exceeds the outstanding balance', { code: 'OVERPAYMENT' });
  }

  try {
    const seq = await nextSequence(sid, 'receipt');
    const payment = await Payment.create({
      schoolId: sid,
      receiptNo: padded(prefix, seq, 6),
      invoiceId: invoice._id,
      studentId: invoice.studentId,
      amount,
      method,
      reference,
      paidAt: paidAt ?? new Date(),
      receivedBy: req.user.id,
    });
    await settleStatus(sid, invoice);
    await audit(req, { action: 'create', entity: 'payments', entityId: payment._id, changes: { invoiceId, amount, method } });
    created(res, { ...payment.toObject(), invoiceBalance: invoice.balance });
  } catch (err) {
    // The money was applied to the invoice but we could not record the receipt: put it back.
    await Invoice.updateOne({ _id: invoice._id, schoolId: sid }, { $inc: { paid: -amount, balance: amount } });
    throw err;
  }
});

router.get('/', guard('payments:read'), async (req, res) => {
  const { page, limit, from, to, ...filters } = listSchema.parse(req.query);
  const paging = paginate({ page, limit });
  const filter = { schoolId: req.tenant.id, ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined)) };
  if (from || to) filter.paidAt = T({ ...(from && { $gte: from }), ...(to && { $lte: to }) });

  const [items, total] = await Promise.all([
    Payment.find(filter).sort({ paidAt: -1, _id: -1 }).skip(paging.skip).limit(paging.limit).lean(),
    Payment.countDocuments(filter),
  ]);
  ok(res, items, pageMeta({ page: page ?? 1, limit: paging.limit }, total));
});

router.get('/:id', guard('payments:read'), async (req, res) => {
  const payment = await Payment.findOne({ _id: req.params.id, schoolId: req.tenant.id }).lean();
  if (!payment) throw new AppError(404, 'Payment not found', { code: 'NOT_FOUND' });
  const invoice = await Invoice.findOne({ _id: payment.invoiceId, schoolId: req.tenant.id }).select('number total paid balance status').lean();
  ok(res, { ...payment, invoice });
});

/** Reverses a payment (admin only) and restores the invoice balance. The receipt is kept, marked void. */
router.post('/:id/void', guard('finance:void'), async (req, res) => {
  const sid = req.tenant.id;
  const payment = await Payment.findOneAndUpdate(
    { _id: req.params.id, schoolId: sid, status: 'valid' },
    { $set: { status: 'void', voidedAt: new Date() } },
    { returnDocument: 'after', lean: true },
  );
  if (!payment) throw new AppError(409, 'Payment not found or already void', { code: 'CANNOT_VOID' });

  const invoice = await Invoice.findOneAndUpdate(
    { _id: payment.invoiceId, schoolId: sid },
    { $inc: { paid: -payment.amount, balance: payment.amount } },
    { returnDocument: 'after', lean: true },
  );
  if (invoice && invoice.status !== 'void') await settleStatus(sid, invoice);

  await audit(req, { action: 'void', entity: 'payments', entityId: payment._id, changes: { amount: payment.amount } });
  ok(res, payment);
});

export default router;
