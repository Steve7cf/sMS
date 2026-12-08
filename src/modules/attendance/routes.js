import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler.js';
import { guard } from '../../middleware/auth.js';
import { SchoolClass } from '../../models/academic.js';
import { Student } from '../../models/people.js';
import { Attendance } from '../../models/assessment.js';
import { ok } from '../../lib/respond.js';
import { assertExists, T, toOid } from '../../lib/mongo.js';
import { isoDate, objectId, pageMeta, paginate } from '../../lib/validators.js';
import { audit } from '../../services/audit.js';

export const mountPath = '/api/v1/attendance';

const STATUSES = ['present', 'absent', 'late', 'excused'];

const markSchema = z.object({
  classId: objectId,
  date: isoDate,
  records: z
    .array(z.object({ studentId: objectId, status: z.enum(STATUSES), note: z.string().trim().max(300).optional() }))
    .min(1)
    .max(500),
});

const listSchema = z.object({
  classId: objectId.optional(),
  studentId: objectId.optional(),
  date: isoDate.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

const summarySchema = z.object({ classId: objectId, from: isoDate, to: isoDate });

const router = Router();

/** Marks (or re-marks) a whole class for one day in a single call. Safe to repeat: it upserts. */
router.post('/mark', guard('attendance:write'), async (req, res) => {
  const { classId, date, records } = markSchema.parse(req.body);
  const sid = req.tenant.id;

  if (date > new Date()) throw new AppError(422, 'Cannot mark attendance for a future date', { code: 'FUTURE_DATE' });
  await assertExists(SchoolClass, classId, sid, 'Class');

  const ids = [...new Set(records.map((r) => r.studentId))];
  if (ids.length !== records.length) throw new AppError(422, 'A student appears more than once', { code: 'DUPLICATE_STUDENT' });

  const inClass = await Student.countDocuments({ schoolId: sid, classId, _id: T({ $in: ids }), deletedAt: null });
  if (inClass !== ids.length) {
    throw new AppError(422, 'Some students do not belong to this class', { code: 'STUDENT_NOT_IN_CLASS' });
  }

  const result = await Attendance.bulkWrite(
    records.map((r) => ({
      updateOne: {
        filter: { schoolId: sid, studentId: r.studentId, date },
        update: { $set: { classId, status: r.status, note: r.note, markedBy: req.user.id } },
        upsert: true,
      },
    })),
    { ordered: false },
  );

  await audit(req, { action: 'mark', entity: 'attendance', entityId: classId, changes: { date, count: records.length } });
  ok(res, { saved: records.length, created: result.upsertedCount, updated: result.modifiedCount });
});

router.get('/', guard('attendance:read'), async (req, res) => {
  const { classId, studentId, date, from, to, page, limit } = listSchema.parse(req.query);
  if (!classId && !studentId) throw new AppError(400, 'Provide classId or studentId', { code: 'BAD_REQUEST' });

  const paging = paginate({ page, limit: limit ?? 100 });
  const filter = { schoolId: req.tenant.id };
  if (classId) filter.classId = classId;
  if (studentId) filter.studentId = studentId;
  if (date) filter.date = date;
  else if (from || to) filter.date = T({ ...(from && { $gte: from }), ...(to && { $lte: to }) });

  const [items, total] = await Promise.all([
    Attendance.find(filter).sort({ date: -1, _id: 1 }).skip(paging.skip).limit(paging.limit).lean(),
    Attendance.countDocuments(filter),
  ]);
  ok(res, items, pageMeta({ page: page ?? 1, limit: paging.limit }, total));
});

/** Per-student counts of each status for a class over a date range. */
router.get('/summary', guard('attendance:read'), async (req, res) => {
  const { classId, from, to } = summarySchema.parse(req.query);
  if (to < from) throw new AppError(422, 'to must be on or after from', { code: 'INVALID_DATES' });

  const rows = await Attendance.aggregate([
    { $match: { schoolId: toOid(req.tenant.id), classId: toOid(classId), date: { $gte: from, $lte: to } } },
    { $group: { _id: { studentId: '$studentId', status: '$status' }, days: { $sum: 1 } } },
  ]);

  const byStudent = new Map();
  for (const { _id, days } of rows) {
    const key = String(_id.studentId);
    const counts = byStudent.get(key) ?? Object.fromEntries(STATUSES.map((s) => [s, 0]));
    counts[_id.status] = days;
    byStudent.set(key, counts);
  }

  ok(
    res,
    [...byStudent.entries()]
      .map(([studentId, counts]) => {
        const totalDays = STATUSES.reduce((sum, s) => sum + counts[s], 0);
        const attended = counts.present + counts.late;
        return { studentId, ...counts, totalDays, attendanceRate: totalDays ? Math.round((attended / totalDays) * 1000) / 10 : null };
      })
      .sort((a, b) => a.studentId.localeCompare(b.studentId)),
  );
});

export default router;
