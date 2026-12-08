import { Router } from 'express';
import { guard } from '../../middleware/auth.js';
import { can } from '../../config/permissions.js';
import { SchoolClass } from '../../models/academic.js';
import { Staff, Student } from '../../models/people.js';
import { Attendance } from '../../models/assessment.js';
import { Invoice, Payment } from '../../models/finance.js';
import { ok } from '../../lib/respond.js';
import { toOid } from '../../lib/mongo.js';

export const mountPath = '/api/v1/dashboard';

const router = Router();

/** Role-aware overview: each block is only computed (and returned) if the user may see that data. */
router.get('/', guard('dashboard:read'), async (req, res) => {
  const sid = req.tenant.id;
  const sidOid = toOid(sid);
  const role = req.user.role;
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  const [people, attendance, fees] = await Promise.all([
    can(role, ['students:read'])
      ? Promise.all([
          Student.countDocuments({ schoolId: sid, status: 'active', deletedAt: null }),
          Staff.countDocuments({ schoolId: sid, status: 'active', deletedAt: null }),
          SchoolClass.countDocuments({ schoolId: sid, deletedAt: null }),
        ])
      : null,
    can(role, ['attendance:read'])
      ? Attendance.aggregate([
          { $match: { schoolId: sidOid, date: today } },
          { $group: { _id: '$status', count: { $sum: 1 } } },
        ])
      : null,
    can(role, ['invoices:read'])
      ? Promise.all([
          Invoice.aggregate([
            { $match: { schoolId: sidOid, status: { $ne: 'void' } } },
            { $group: { _id: null, invoiced: { $sum: '$total' }, collected: { $sum: '$paid' }, outstanding: { $sum: '$balance' }, invoices: { $sum: 1 } } },
          ]),
          Payment.find({ schoolId: sid, status: 'valid' }).sort({ paidAt: -1 }).limit(5).select('receiptNo amount method paidAt studentId').lean(),
        ])
      : null,
  ]);

  const data = {};

  if (people) {
    const [students, staff, classes] = people;
    data.counts = { students, staff, classes };
  }

  if (attendance) {
    const counts = Object.fromEntries(attendance.map((a) => [a._id, a.count]));
    const marked = Object.values(counts).reduce((a, b) => a + b, 0);
    data.attendanceToday = {
      marked,
      ...counts,
      rate: marked ? Math.round((((counts.present ?? 0) + (counts.late ?? 0)) / marked) * 1000) / 10 : null,
    };
  }

  if (fees) {
    const [totals, recentPayments] = fees;
    const t = totals[0] ?? { invoiced: 0, collected: 0, outstanding: 0, invoices: 0 };
    data.fees = {
      invoiced: t.invoiced,
      collected: t.collected,
      outstanding: t.outstanding,
      invoices: t.invoices,
      collectionRate: t.invoiced ? Math.round((t.collected / t.invoiced) * 1000) / 10 : null,
      recentPayments,
    };
  }

  ok(res, data);
});

export default router;
