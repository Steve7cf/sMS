import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler.js';
import { guard } from '../../middleware/auth.js';
import { ClassSubject, Subject } from '../../models/academic.js';
import { Student } from '../../models/people.js';
import { Exam, GradingScale, Result } from '../../models/assessment.js';
import { ok } from '../../lib/respond.js';
import { T, toOid } from '../../lib/mongo.js';
import { objectId, pageMeta, paginate } from '../../lib/validators.js';
import { audit } from '../../services/audit.js';
import { gradeFor, round2, withPositions } from '../../services/grading.js';

export const mountPath = '/api/v1/results';

const bulkSchema = z.object({
  examId: objectId,
  subjectId: objectId,
  entries: z
    .array(
      z.object({
        studentId: objectId,
        marks: z.number().min(0).nullable().optional(),
        absent: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(500),
});

const listSchema = z.object({
  examId: objectId.optional(),
  studentId: objectId.optional(),
  subjectId: objectId.optional(),
  classId: objectId.optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

const router = Router();

router.param('studentId', (_req, _res, next, id) =>
  objectId.safeParse(id).success ? next() : next(new AppError(400, 'Invalid id', { code: 'BAD_ID' })),
);

async function loadExam(req, examId) {
  const exam = await Exam.findOne({ _id: examId, schoolId: req.tenant.id, deletedAt: null }).lean();
  if (!exam) throw new AppError(404, 'Exam not found', { code: 'NOT_FOUND' });
  return exam;
}

async function loadScale(req, exam) {
  const filter = exam.gradingScaleId
    ? { _id: exam.gradingScaleId, schoolId: req.tenant.id, deletedAt: null }
    : { schoolId: req.tenant.id, isDefault: true, deletedAt: null };
  const scale = await GradingScale.findOne(filter).lean();
  if (!scale) throw new AppError(422, 'No grading scale is configured for this exam', { code: 'NO_GRADING_SCALE' });
  return scale;
}

/** Total marks per student for an exam, best first, with tied students sharing a position. */
async function rankExam(req, exam) {
  const rows = await Result.aggregate([
    { $match: { schoolId: toOid(req.tenant.id), examId: toOid(exam._id), marks: { $ne: null } } },
    { $group: { _id: '$studentId', total: { $sum: '$marks' }, subjects: { $sum: 1 }, percentageSum: { $sum: '$percentage' } } },
    { $sort: { total: -1, _id: 1 } },
  ]);
  return withPositions(
    rows.map((r) => ({
      studentId: String(r._id),
      total: round2(r.total),
      subjects: r.subjects,
      averagePercentage: r.subjects ? round2(r.percentageSum / r.subjects) : null,
    })),
  );
}

/** Enter or correct one subject's marks for many students. Grades are computed here, not by the client. */
router.post('/bulk', guard('results:write'), async (req, res) => {
  const { examId, subjectId, entries } = bulkSchema.parse(req.body);
  const sid = req.tenant.id;

  const exam = await loadExam(req, examId);
  if (exam.published && req.user.role !== 'admin') {
    throw new AppError(409, 'This exam is published. Only an admin can change its marks.', { code: 'EXAM_PUBLISHED' });
  }

  const [scale, subject, offered] = await Promise.all([
    loadScale(req, exam),
    Subject.exists({ _id: subjectId, schoolId: sid, deletedAt: null }),
    ClassSubject.exists({ schoolId: sid, classId: exam.classId, subjectId, deletedAt: null }),
  ]);
  if (!subject) throw new AppError(422, 'Subject not found', { code: 'REFERENCE_NOT_FOUND' });
  if (!offered) throw new AppError(422, 'This class does not take that subject', { code: 'SUBJECT_NOT_OFFERED' });

  const ids = entries.map((e) => e.studentId);
  if (new Set(ids).size !== ids.length) throw new AppError(422, 'A student appears more than once', { code: 'DUPLICATE_STUDENT' });
  const found = await Student.countDocuments({ schoolId: sid, classId: exam.classId, _id: T({ $in: ids }), deletedAt: null });
  if (found !== ids.length) throw new AppError(422, 'Some students do not belong to this exam\'s class', { code: 'STUDENT_NOT_IN_CLASS' });

  const problems = [];
  const ops = entries.map((e, i) => {
    const absent = Boolean(e.absent);
    const marks = absent ? null : (e.marks ?? null);
    if (marks !== null && marks > exam.maxMarks) problems.push({ index: i, studentId: e.studentId, message: `Marks cannot exceed ${exam.maxMarks}` });

    let percentage = null;
    let grade = null;
    let points = null;
    if (marks !== null) {
      percentage = round2((marks / exam.maxMarks) * 100);
      const band = gradeFor(scale, percentage);
      grade = band.grade;
      points = band.points ?? null;
    }

    return {
      updateOne: {
        filter: { schoolId: sid, examId, studentId: e.studentId, subjectId },
        update: { $set: { classId: exam.classId, marks, absent, percentage, grade, points, enteredBy: req.user.id } },
        upsert: true,
      },
    };
  });
  if (problems.length) throw new AppError(422, 'Some marks are invalid', { code: 'INVALID_MARKS', details: problems });

  const result = await Result.bulkWrite(ops, { ordered: false });
  await audit(req, { action: 'enter-marks', entity: 'results', entityId: examId, changes: { subjectId, count: entries.length } });
  ok(res, { saved: entries.length, created: result.upsertedCount, updated: result.modifiedCount });
});

router.get('/', guard('results:read'), async (req, res) => {
  const { examId, studentId, subjectId, classId, page, limit } = listSchema.parse(req.query);
  if (!examId && !studentId) throw new AppError(400, 'Provide examId or studentId', { code: 'BAD_REQUEST' });

  const paging = paginate({ page, limit: limit ?? 100 });
  const filter = { schoolId: req.tenant.id, ...(examId && { examId }), ...(studentId && { studentId }), ...(subjectId && { subjectId }), ...(classId && { classId }) };

  const [items, total] = await Promise.all([
    Result.find(filter).sort({ studentId: 1, subjectId: 1 }).skip(paging.skip).limit(paging.limit).lean(),
    Result.countDocuments(filter),
  ]);
  ok(res, items, pageMeta({ page: page ?? 1, limit: paging.limit }, total));
});

/** Class ranking for an exam: total, average and position per student. */
router.get('/ranking', guard('results:read'), async (req, res) => {
  const { examId } = z.object({ examId: objectId }).parse(req.query);
  const exam = await loadExam(req, examId);
  const ranking = await rankExam(req, exam);

  const students = await Student.find({ schoolId: req.tenant.id, _id: T({ $in: ranking.map((r) => r.studentId) }) })
    .select('studentNo firstName lastName')
    .lean();
  const byId = new Map(students.map((s) => [String(s._id), s]));

  ok(
    res,
    ranking.map((r) => ({
      ...r,
      studentNo: byId.get(r.studentId)?.studentNo,
      name: byId.get(r.studentId) && `${byId.get(r.studentId).firstName} ${byId.get(r.studentId).lastName}`,
    })),
    { examId, classSize: ranking.length },
  );
});

/** One student's report for one exam: per-subject marks and grades, total, average, overall grade and position. */
router.get('/report/:studentId', guard('results:read'), async (req, res) => {
  const { examId } = z.object({ examId: objectId }).parse(req.query);
  const sid = req.tenant.id;

  const [exam, student] = await Promise.all([
    loadExam(req, examId),
    Student.findOne({ _id: req.params.studentId, schoolId: sid, deletedAt: null }).select('studentNo firstName lastName classId').lean(),
  ]);
  if (!student) throw new AppError(404, 'Student not found', { code: 'NOT_FOUND' });

  const [scale, rows, ranking] = await Promise.all([
    loadScale(req, exam),
    Result.find({ schoolId: sid, examId, studentId: student._id }).lean(),
    rankExam(req, exam),
  ]);
  const subjects = await Subject.find({ schoolId: sid, _id: T({ $in: rows.map((r) => r.subjectId) }) }).select('name code').lean();
  const subjectById = new Map(subjects.map((s) => [String(s._id), s]));

  const scored = rows.filter((r) => r.marks !== null);
  const total = scored.reduce((sum, r) => sum + r.marks, 0);
  const averagePercentage = scored.length ? round2(scored.reduce((sum, r) => sum + r.percentage, 0) / scored.length) : null;
  const overall = averagePercentage === null ? null : gradeFor(scale, averagePercentage);
  const mine = ranking.find((r) => r.studentId === String(student._id));

  ok(res, {
    student: { id: String(student._id), studentNo: student.studentNo, name: `${student.firstName} ${student.lastName}` },
    exam: { id: String(exam._id), name: exam.name, maxMarks: exam.maxMarks, published: exam.published },
    subjects: rows
      .map((r) => ({
        subjectId: String(r.subjectId),
        subject: subjectById.get(String(r.subjectId))?.name,
        code: subjectById.get(String(r.subjectId))?.code,
        marks: r.marks,
        absent: r.absent,
        percentage: r.percentage,
        grade: r.grade,
      }))
      .sort((a, b) => (a.subject ?? '').localeCompare(b.subject ?? '')),
    summary: {
      total: round2(total),
      averagePercentage,
      overallGrade: overall?.grade ?? null,
      remark: overall?.remark ?? null,
      passed: averagePercentage === null ? null : averagePercentage >= scale.passMark,
      position: mine?.position ?? null,
      classSize: ranking.length,
    },
  });
});

export default router;
