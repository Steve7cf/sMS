/**
 * End-to-end API test. Drives the real app over HTTP against a real MongoDB (it DROPS the database named
 * in MONGO_URI, default mongodb://127.0.0.1:27017/sms_e2e, so never point it at real data).
 *
 *   npm run test:e2e
 *
 * Covers: platform login and school provisioning, auth + CSRF, roles and permissions, every module's happy
 * path and validation errors, concurrent payments, tenant isolation, and account lockout.
 */
process.env.NODE_ENV = 'test';
process.env.MONGO_URI ??= 'mongodb://127.0.0.1:27017/sms_e2e';
process.env.SESSION_SECRET = 'a'.repeat(40);
process.env.CSRF_SECRET = 'b'.repeat(40);
process.env.BASE_DOMAIN = 'example.test';
process.env.LOG_LEVEL = 'silent';

import http from 'node:http';
import mongoose from 'mongoose';

const { connectDB } = await import('../src/config/db.js');
const { createApp } = await import('../src/app.js');
const { PlatformAdmin } = await import('../src/models/system.js');
const { Student } = await import('../src/models/people.js');
const { hashPassword } = await import('../src/lib/passwords.js');

await connectDB();
await mongoose.connection.dropDatabase();
const app = await createApp();
for (const m of Object.values(mongoose.models)) await m.syncIndexes(); // builds the unique/partial indexes (autoIndex is off in production)
const server = http.createServer(app).listen(0);
const port = server.address().port;

/* ------------------------------ tiny client ------------------------------ */
const jars = {}; // host -> { cookies, csrf }
const jar = (host) => (jars[host] ??= { cookies: {}, csrf: null });

function raw(host, method, path, body, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const j = jar(host);
    const data = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
    const cookie = Object.entries(j.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
    const r = http.request(
      { port, method, path, headers: { Host: host, ...(cookie && { Cookie: cookie }), ...(data && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }), ...extraHeaders } },
      (res) => {
        let buf = '';
        res.on('data', (c) => (buf += c));
        res.on('end', () => {
          for (const c of res.headers['set-cookie'] ?? []) {
            const [kv] = c.split(';');
            const i = kv.indexOf('=');
            j.cookies[kv.slice(0, i)] = kv.slice(i + 1);
          }
          let json;
          try { json = JSON.parse(buf); } catch {}
          resolve({ status: res.statusCode, json, text: buf });
        });
      },
    );
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

async function call(host, method, path, body) {
  const j = jar(host);
  if (!['GET', 'HEAD'].includes(method) && !j.csrf) {
    const t = await raw(host, 'GET', '/api/v1/csrf-token');
    j.csrf = t.json.csrfToken;
  }
  const res = await raw(host, method, path, body, j.csrf ? { 'X-CSRF-Token': j.csrf } : {});
  if (res.json?.data?.csrfToken) j.csrf = res.json.data.csrfToken; // login rotates the session, so the token changes
  return res;
}

async function probe(host, method, path, cookieString) {
  const keep = jars[host];
  jars[host] = { cookies: {}, csrf: null };
  const res = await raw(host, method, path, undefined, { Cookie: cookieString });
  jars[host] = keep;
  return res;
}

let pass = 0;
let fail = 0;
const check = (name, cond, detail = '') => {
  cond ? pass++ : fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : `  -> ${String(detail).slice(0, 300)}`}`);
};
const section = (t) => console.log(`\n== ${t}`);

const PW = 'Correct-Horse-Battery-9';
const ADMIN = 'admin.example.test';
const A = 'stmarys.example.test';
const B = 'hillview.example.test';
const login = (host, email, password = PW) => call(host, 'POST', '/api/v1/auth/login', { email, password });
const id = (r) => r.json?.data?._id;

/* ------------------------------ platform ------------------------------ */
section('Platform: login and school provisioning');
await PlatformAdmin.create({ name: 'Root', email: 'root@platform.test', passwordHash: await hashPassword(PW) });

let r = await call(ADMIN, 'GET', '/api/v1/platform/schools');
check('platform API requires login', r.status === 401, r.status);
r = await login(ADMIN, 'root@platform.test', 'wrong-password-123');
check('wrong platform password rejected', r.status === 401, r.status);
r = await login(ADMIN, 'root@platform.test');
check('platform login ok', r.status === 200 && r.json?.data?.user?.role === 'superadmin', r.text);

r = await call(ADMIN, 'POST', '/api/v1/platform/schools', { name: "St Mary's", subdomain: 'stmarys', preset: 'tz-secondary', admin: { name: 'Head Admin', email: 'admin@stmarys.test', password: PW } });
check('create school A', r.status === 201 && r.json?.data?.subdomain === 'stmarys', r.text);
r = await call(ADMIN, 'POST', '/api/v1/platform/schools', { name: 'Hill View', subdomain: 'hillview', preset: 'tz-primary', admin: { name: 'Hill Admin', email: 'admin@hillview.test', password: PW } });
check('create school B', r.status === 201, r.text);
r = await call(ADMIN, 'POST', '/api/v1/platform/schools', { name: 'Dup', subdomain: 'stmarys', admin: { name: 'X', email: 'x@x.test', password: PW } });
check('duplicate subdomain -> 409', r.status === 409, r.text);
r = await call(ADMIN, 'POST', '/api/v1/platform/schools', { name: 'Bad', subdomain: 'admin', admin: { name: 'X', email: 'x@x.test', password: PW } });
check('reserved subdomain rejected', [409, 422].includes(r.status), r.text);
r = await call(ADMIN, 'GET', '/api/v1/platform/schools');
check('list schools', r.status === 200 && r.json?.meta?.total === 2, r.text);

r = await raw(A, 'GET', '/api/v1/platform/schools');
check('platform routes are not reachable on a school host', r.status === 404, r.status);

/* ------------------------------ auth ------------------------------ */
section('Auth');
r = await call(A, 'GET', '/api/v1/students');
check('unauthenticated -> 401', r.status === 401, r.status);
r = await call(A, 'POST', '/api/v1/auth/login', { email: { $ne: null }, password: { $ne: null } });
check('NoSQL-injection login payload rejected', r.status === 400, r.text);
r = await login(A, 'admin@stmarys.test');
check('school admin login', r.status === 200 && r.json?.data?.mustChangePassword === true, r.text);
r = await call(A, 'GET', '/api/v1/auth/me');
check('me', r.status === 200 && r.json?.data?.school?.subdomain === 'stmarys' && r.json?.data?.role === 'admin', r.text);

// the platform session must not work on a school host and vice versa
const platformCookies = { ...jar(ADMIN).cookies };
const cross = await probe(A, 'GET', '/api/v1/auth/me', Object.entries(platformCookies).map(([k, v]) => `${k}=${v}`).join('; '));
check('platform session is useless on a school host', cross.status === 401, cross.status);

r = await call(A, 'POST', '/api/v1/auth/change-password', { currentPassword: PW, newPassword: 'Brand-New-Passphrase-77' });
check('change password', r.status === 200, r.text);
r = await call(A, 'POST', '/api/v1/auth/change-password', { currentPassword: 'Brand-New-Passphrase-77', newPassword: PW });
check('change password back', r.status === 200, r.text);

/* ------------------------------ users + RBAC ------------------------------ */
section('Users and roles');
const mkUser = (name, email, role) => call(A, 'POST', '/api/v1/users', { name, email, role, password: PW });
r = await mkUser('Tina Teacher', 'teacher@stmarys.test', 'teacher');
check('create teacher', r.status === 201 && !('passwordHash' in (r.json?.data ?? {})), r.text);
const teacherId = id(r);
r = await mkUser('Alex Accountant', 'acc@stmarys.test', 'accountant');
check('create accountant', r.status === 201, r.text);
r = await mkUser('Pat Parent', 'parent@stmarys.test', 'parent');
check('create parent', r.status === 201, r.text);
r = await mkUser('Dup', 'teacher@stmarys.test', 'teacher');
check('duplicate email -> 409', r.status === 409, r.text);
r = await call(A, 'POST', '/api/v1/users', { name: 'W', email: 'w@x.test', role: 'teacher', password: 'short' });
check('weak password -> 400', r.status === 400, r.text);
r = await call(A, 'GET', '/api/v1/users?role=teacher');
check('filter users by role', r.status === 200 && r.json?.meta?.total === 1, r.text);

/* ------------------------------ academic setup ------------------------------ */
section('Academic setup');
r = await call(A, 'POST', '/api/v1/academic-years', { name: '2026', startDate: '2026-01-05', endDate: '2026-12-04' });
check('create academic year', r.status === 201, r.text);
const yearId = id(r);
r = await call(A, 'POST', '/api/v1/academic-years', { name: 'bad', startDate: '2026-05-01', endDate: '2026-01-01' });
check('end before start -> 422', r.status === 422, r.text);
r = await call(A, 'POST', `/api/v1/academic-years/${yearId}/set-current`);
check('set current year', r.status === 200 && r.json?.data?.isCurrent === true, r.text);
r = await call(A, 'POST', '/api/v1/terms', { academicYearId: yearId, name: 'Term 1', startDate: '2026-01-05', endDate: '2026-04-10' });
check('create term', r.status === 201, r.text);
const termId = id(r);
r = await call(A, 'POST', '/api/v1/terms', { academicYearId: '64b7f0a1c2d3e4f5a6b7c8d9', name: 'Ghost', startDate: '2026-01-05', endDate: '2026-04-10' });
check('term with unknown year -> 422', r.status === 422, r.text);

r = await call(A, 'POST', '/api/v1/classes', { name: 'Form 1', stream: 'A', level: 1, capacity: 45 });
check('create class', r.status === 201, r.text);
const classId = id(r);
r = await call(A, 'POST', '/api/v1/classes', { name: 'Form 2', stream: 'A', level: 2 });
const class2Id = id(r);
r = await call(A, 'POST', '/api/v1/classes', { name: 'Form 1', stream: 'A' });
check('duplicate class -> 409', r.status === 409, r.text);

r = await call(A, 'POST', '/api/v1/subjects', { name: 'Mathematics', code: 'math' });
check('create subject (code upper-cased)', r.status === 201 && r.json?.data?.code === 'MATH', r.text);
const mathId = id(r);
r = await call(A, 'POST', '/api/v1/subjects', { name: 'English', code: 'ENG' });
const engId = id(r);
r = await call(A, 'POST', '/api/v1/subjects', { name: 'Physics', code: 'PHY' });
const phyId = id(r);

r = await call(A, 'POST', '/api/v1/staff', { firstName: 'Tina', lastName: 'Teacher', subjectIds: [mathId] });
check('create staff with generated number', r.status === 201 && r.json?.data?.staffNo === 'STF-00001', r.text);
const staffId = id(r);
r = await call(A, 'POST', '/api/v1/class-subjects', { classId, subjectId: mathId, teacherId: staffId });
check('assign Math to class', r.status === 201, r.text);
r = await call(A, 'POST', '/api/v1/class-subjects', { classId, subjectId: engId });
check('assign English to class', r.status === 201, r.text);
r = await call(A, 'POST', '/api/v1/class-subjects', { classId, subjectId: mathId });
check('duplicate class-subject -> 409', r.status === 409, r.text);

/* ------------------------------ students ------------------------------ */
section('Students');
const mkStudent = (firstName, lastName, extra = {}) =>
  call(A, 'POST', '/api/v1/students', { firstName, lastName, gender: 'female', dateOfBirth: '2011-03-02', classId, guardians: [{ name: 'Parent', phone: '+255712345678', isPrimary: true }], ...extra });
r = await mkStudent('Amina', 'Juma');
check('create student, number generated server-side', r.status === 201 && r.json?.data?.studentNo === 'STU-00001', r.text);
const amina = id(r);
const baraka = id(await mkStudent('Baraka', 'Mushi', { gender: 'male' }));
const chausiku = id(await mkStudent('Chausiku', 'Ali'));
r = await call(A, 'POST', '/api/v1/students', { firstName: 'X', lastName: 'Y', gender: 'male', dateOfBirth: '2011-03-02', classId, studentNo: 'HACK-1', schoolId: '64b7f0a1c2d3e4f5a6b7c8d9' });
check('client-supplied studentNo/schoolId ignored', r.status === 201 && r.json?.data?.studentNo === 'STU-00004' && r.json?.data?.schoolId !== '64b7f0a1c2d3e4f5a6b7c8d9', r.text);
const extraStudent = id(r);
r = await call(A, 'GET', '/api/v1/students?q=ami');
check('search by name prefix', r.status === 200 && r.json?.data?.length === 1 && r.json.data[0].firstName === 'Amina', r.text);
r = await call(A, 'GET', `/api/v1/students?classId=${classId}&limit=2&page=2&sort=lastName`);
check('pagination + sort', r.status === 200 && r.json?.data?.length === 2 && r.json?.meta?.total === 4, r.text);
r = await call(A, 'GET', '/api/v1/students?sort=passwordHash');
check('sorting by unlisted field rejected', r.status === 400, r.text);
r = await call(A, 'GET', '/api/v1/students?limit=5000');
check('limit capped by validation', r.status === 400, r.text);
r = await call(A, 'PATCH', `/api/v1/students/${amina}`, { address: 'Ilala, Dar es Salaam', studentNo: 'STU-99999' });
check('patch student; studentNo immutable', r.status === 200 && r.json?.data?.studentNo === 'STU-00001' && r.json?.data?.address === 'Ilala, Dar es Salaam', r.text);
r = await call(A, 'GET', '/api/v1/students/not-an-id');
check('bad id -> 400', r.status === 400, r.text);
r = await call(A, 'DELETE', `/api/v1/classes/${classId}`);
check('cannot delete class with active students', r.status === 409, r.text);
r = await call(A, 'DELETE', `/api/v1/students/${extraStudent}`);
check('soft delete student', r.status === 200, r.text);
r = await call(A, 'GET', `/api/v1/students/${extraStudent}`);
check('deleted student is gone', r.status === 404, r.status);
r = await call(A, 'POST', '/api/v1/students/promote', { fromClassId: classId });
check('promote needs a target', r.status === 400, r.text);

/* ------------------------------ attendance ------------------------------ */
section('Attendance');
const today = new Date().toISOString().slice(0, 10);
const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
const mark = (date, statuses) => call(A, 'POST', '/api/v1/attendance/mark', { classId, date, records: [amina, baraka, chausiku].map((studentId, i) => ({ studentId, status: statuses[i] })) });
r = await mark(yesterday, ['present', 'absent', 'late']);
check('mark attendance', r.status === 200 && r.json?.data?.saved === 3, r.text);
r = await mark(today, ['present', 'present', 'present']);
check('mark today', r.status === 200, r.text);
r = await mark(today, ['present', 'excused', 'present']);
check('re-marking is idempotent (upsert)', r.status === 200, r.text);
r = await call(A, 'GET', `/api/v1/attendance?classId=${classId}&date=${today}`);
check('list attendance -> 3 rows, still unique', r.status === 200 && r.json?.meta?.total === 3, r.text);
r = await call(A, 'POST', '/api/v1/attendance/mark', { classId, date: '2999-01-01', records: [{ studentId: amina, status: 'present' }] });
check('future date rejected', r.status === 422, r.text);
r = await call(A, 'POST', '/api/v1/attendance/mark', { classId: class2Id, date: today, records: [{ studentId: amina, status: 'present' }] });
check('student from another class rejected', r.status === 422, r.text);
r = await call(A, 'GET', `/api/v1/attendance/summary?classId=${classId}&from=${yesterday}&to=${today}`);
const aminaSummary = r.json?.data?.find((s) => s.studentId === amina);
const barakaSummary = r.json?.data?.find((s) => s.studentId === baraka);
check('attendance summary', r.status === 200 && aminaSummary?.present === 2 && aminaSummary?.attendanceRate === 100 && barakaSummary?.absent === 1 && barakaSummary?.excused === 1, r.text);

/* ------------------------------ exams + results ------------------------------ */
section('Exams, results, ranking, report card');
r = await call(A, 'POST', '/api/v1/exams', { name: 'Midterm', termId, classId, type: 'midterm', maxMarks: 100 });
check('create exam', r.status === 201, r.text);
const examId = id(r);
const bulk = (subjectId, entries) => call(A, 'POST', '/api/v1/results/bulk', { examId, subjectId, entries });
r = await bulk(phyId, [{ studentId: amina, marks: 50 }]);
check('subject not offered by class -> 422', r.status === 422, r.text);
r = await bulk(mathId, [{ studentId: amina, marks: 101 }]);
check('marks above maximum -> 422', r.status === 422 && r.json?.error?.code === 'INVALID_MARKS', r.text);
r = await bulk(mathId, [{ studentId: amina, marks: 80 }, { studentId: baraka, marks: 60 }, { studentId: chausiku, marks: 60 }]);
check('enter Math marks', r.status === 200 && r.json?.data?.created === 3, r.text);
r = await bulk(engId, [{ studentId: amina, marks: 70 }, { studentId: baraka, marks: 50 }, { studentId: chausiku, marks: 55 }]);
check('enter English marks', r.status === 200, r.text);
r = await bulk(engId, [{ studentId: baraka, marks: 55 }]);
check('correcting a mark updates, not duplicates', r.status === 200 && r.json?.data?.created === 0, r.text);
r = await call(A, 'GET', `/api/v1/results?examId=${examId}`);
check('6 result rows', r.status === 200 && r.json?.meta?.total === 6, r.text);
r = await call(A, 'GET', `/api/v1/results/ranking?examId=${examId}`);
const rank = r.json?.data ?? [];
check('ranking: Amina 1st (150), Baraka 2nd (115), Chausiku 3rd (115 tie)->shared', rank[0]?.studentId === amina && rank[0]?.total === 150 && rank[0]?.position === 1 && rank[1]?.total === 115 && rank[1]?.position === 2 && rank[2]?.position === 2, JSON.stringify(rank));
r = await call(A, 'GET', `/api/v1/results/report/${amina}?examId=${examId}`);
const rep = r.json?.data;
check('report card: total, average, grade from school scale, position', r.status === 200 && rep?.summary?.total === 150 && rep?.summary?.averagePercentage === 75 && rep?.summary?.overallGrade === 'A' && rep?.summary?.position === 1 && rep?.subjects?.length === 2 && rep?.subjects[0]?.subject === 'English', r.text);
r = await call(A, 'PATCH', `/api/v1/exams/${examId}`, { maxMarks: 50 });
check('exam locked once marks exist', r.status === 409, r.text);
r = await call(A, 'POST', `/api/v1/exams/${examId}/publish`);
check('publish exam', r.status === 200 && r.json?.data?.published === true, r.text);

/* ------------------------------ roles on real endpoints ------------------------------ */
section('Role-based access');
const T_HOST = A; // separate cookie jar needed per user: emulate by swapping jars
const saved = jars[A];
const asUser = async (email, fn) => {
  jars[A] = { cookies: {}, csrf: null };
  const lr = await login(A, email);
  const out = await fn(lr);
  jars[A] = saved;
  return out;
};
await asUser('teacher@stmarys.test', async (lr) => {
  check('teacher login', lr.status === 200, lr.text);
  let x = await call(A, 'GET', '/api/v1/students');
  check('teacher can read students', x.status === 200, x.status);
  x = await call(A, 'POST', '/api/v1/fee-structures', { name: 'x', termId, classId, items: [{ name: 'a', amount: 1 }] });
  check('teacher cannot create fee structures -> 403', x.status === 403, x.status);
  x = await call(A, 'GET', '/api/v1/users');
  check('teacher cannot list users -> 403', x.status === 403, x.status);
  x = await call(A, 'GET', '/api/v1/audit-logs');
  check('teacher cannot read audit logs -> 403', x.status === 403, x.status);
  x = await call(A, 'POST', '/api/v1/results/bulk', { examId, subjectId: mathId, entries: [{ studentId: amina, marks: 90 }] });
  check('teacher cannot edit published exam -> 409', x.status === 409, x.text);
  x = await call(A, 'GET', '/api/v1/dashboard');
  check('teacher dashboard has no fee data', x.status === 200 && x.json?.data?.fees === undefined && x.json?.data?.counts?.students === 3, x.text);
});
await asUser('acc@stmarys.test', async (lr) => {
  let x = await call(A, 'POST', '/api/v1/results/bulk', { examId, subjectId: mathId, entries: [{ studentId: amina, marks: 90 }] });
  check('accountant cannot enter marks -> 403', x.status === 403, x.status);
  x = await call(A, 'GET', '/api/v1/invoices');
  check('accountant can read invoices', x.status === 200, x.status);
});

/* ------------------------------ finance ------------------------------ */
section('Fees, invoices, payments');
r = await call(A, 'POST', '/api/v1/fee-structures', { name: 'Form 1 Term 1', termId, classId, items: [{ name: 'Tuition', amount: 500000 }, { name: 'Transport', amount: 100000, optional: true }, { name: 'Exams', amount: 20000 }], total: 1 });
check('fee structure: total computed server-side (optional excluded)', r.status === 201 && r.json?.data?.total === 520000, r.text);
const feeId = id(r);
r = await call(A, 'POST', '/api/v1/fee-structures', { name: 'Bad', termId, classId, items: [{ name: 'Tuition', amount: 1.5 }] });
check('fractional amounts rejected', r.status === 400, r.text);
r = await call(A, 'POST', '/api/v1/invoices/generate', { feeStructureId: feeId, dueDate: '2026-01-31' });
check('generate invoices for the class', r.status === 201 && r.json?.data?.created === 3, r.text);
r = await call(A, 'POST', '/api/v1/invoices/generate', { feeStructureId: feeId, dueDate: '2026-01-31' });
check('re-running generate is idempotent', r.status === 200 && r.json?.data?.created === 0 && r.json?.data?.skipped === 3, r.text);
r = await call(A, 'GET', `/api/v1/invoices?studentId=${amina}`);
const inv = r.json?.data?.[0];
check('invoice numbered and totalled', inv?.number === 'INV-000001' || /^INV-\d{6}$/.test(inv?.number), r.text);
check('invoice starts unpaid', inv?.status === 'unpaid' && inv?.balance === 520000 && inv?.paid === 0, r.text);
const pay = (amount, extra = {}) => call(A, 'POST', '/api/v1/payments', { invoiceId: inv._id, amount, method: 'mobile_money', reference: 'MPESA123', ...extra });
r = await pay(200000);
check('partial payment', r.status === 201 && r.json?.data?.invoiceBalance === 320000 && /^RCT-\d{6}$/.test(r.json?.data?.receiptNo), r.text);
const firstPaymentId = id(r);
r = await pay(400000);
check('overpayment -> 422', r.status === 422 && r.json?.error?.code === 'OVERPAYMENT', r.text);
r = await pay(0);
check('zero amount -> 400', r.status === 400, r.text);
r = await call(A, 'GET', `/api/v1/invoices/${inv._id}`);
check('invoice is partial with payment history', r.json?.data?.status === 'partial' && r.json?.data?.payments?.length === 1, r.text);

// 4 simultaneous payments of 100000 against a 320000 balance: exactly 3 may succeed.
const burst = await Promise.all([pay(100000), pay(100000), pay(100000), pay(100000)]);
const okCount = burst.filter((x) => x.status === 201).length;
r = await call(A, 'GET', `/api/v1/invoices/${inv._id}`);
check('concurrent payments cannot overpay (3 of 4 succeed)', okCount === 3 && r.json?.data?.balance === 20000 && r.json?.data?.paid === 500000, `ok=${okCount} ${r.text}`);
const receipts = new Set(burst.filter((x) => x.status === 201).map((x) => x.json.data.receiptNo));
check('receipt numbers are unique under concurrency', receipts.size === 3, [...receipts].join());

r = await pay(20000);
r = await call(A, 'GET', `/api/v1/invoices/${inv._id}`);
check('fully paid invoice -> paid', r.json?.data?.status === 'paid' && r.json?.data?.balance === 0, r.text);
r = await pay(1);
check('paying a settled invoice -> 409', r.status === 409, r.text);

r = await call(A, 'POST', `/api/v1/payments/${firstPaymentId}/void`);
check('admin voids a payment', r.status === 200 && r.json?.data?.status === 'void', r.text);
r = await call(A, 'GET', `/api/v1/invoices/${inv._id}`);
check('voiding restores the balance and status', r.json?.data?.balance === 200000 && r.json?.data?.status === 'partial', r.text);
r = await call(A, 'POST', `/api/v1/payments/${firstPaymentId}/void`);
check('cannot void twice -> 409', r.status === 409, r.text);

r = await call(A, 'GET', '/api/v1/invoices/defaulters');
check('defaulters: 3 overdue invoices, largest balance first', r.status === 200 && r.json?.meta?.total === 3 && r.json.data[0].balance >= r.json.data[1].balance, r.text);
r = await call(A, 'POST', `/api/v1/invoices/${inv._id}/void`);
check('cannot void an invoice that has payments', r.status === 409, r.text);

r = await call(A, 'GET', '/api/v1/dashboard');
const dash = r.json?.data;
check('dashboard: counts, attendance, fee totals', r.status === 200 && dash?.counts?.students === 3 && dash?.attendanceToday?.marked === 3 && dash?.fees?.invoiced === 1_560_000 && dash?.fees?.recentPayments?.length === 4 && dash.fees.collected === 320000 && dash.fees.outstanding === 1_240_000 && dash.fees.invoices === 3, r.text);

/* ------------------------------ announcements ------------------------------ */
section('Announcements');
await call(A, 'POST', '/api/v1/announcements', { title: 'Staff meeting', body: 'Friday 3pm', audience: ['teacher'] });
await call(A, 'POST', '/api/v1/announcements', { title: 'School closes early', body: 'Thursday', audience: [] });
await call(A, 'POST', '/api/v1/announcements', { title: 'Scheduled for later', body: 'x', publishAt: '2099-01-01T00:00:00.000Z' });
r = await call(A, 'GET', '/api/v1/announcements');
check('admin sees all 3', r.json?.meta?.total === 3, r.text);
await asUser('teacher@stmarys.test', async () => {
  const x = await call(A, 'GET', '/api/v1/announcements');
  check('teacher sees own-audience + everyone, not scheduled', x.json?.meta?.total === 2, x.text);
});
await asUser('parent@stmarys.test', async () => {
  const x = await call(A, 'GET', '/api/v1/announcements');
  check('parent sees only the general one', x.json?.meta?.total === 1 && x.json.data[0].title === 'School closes early', x.text);
});

/* ------------------------------ settings, grading, audit ------------------------------ */
section('Settings, grading scales, audit log');
r = await call(A, 'PUT', '/api/v1/settings', { motto: 'Excellence', currency: 'tzs', receiptPrefix: 'rc' });
check('update settings (normalised)', r.status === 200 && r.json?.data?.currency === 'TZS' && r.json?.data?.receiptPrefix === 'RC', r.text);
r = await call(A, 'POST', '/api/v1/grading-scales', { name: 'Broken', boundaries: [{ min: 50, grade: 'P' }, { min: 20, grade: 'F' }] });
check('grading scale must cover 0 -> 422', r.status === 422, r.text);
r = await call(A, 'GET', '/api/v1/grading-scales');
check('preset grading scale was provisioned as default', r.json?.data?.length === 1 && r.json.data[0].isDefault === true && r.json.data[0].boundaries.length === 5, r.text);
r = await call(A, 'GET', '/api/v1/audit-logs?entity=payments');
check('audit log recorded payments', r.status === 200 && r.json?.meta?.total >= 4, r.text);
check('audit log never stores passwords', !JSON.stringify((await call(A, 'GET', '/api/v1/audit-logs?limit=100')).json).match(/Correct-Horse|passwordHash/), '');

/* ------------------------------ tenant isolation ------------------------------ */
section('Tenant isolation');
r = await login(B, 'admin@hillview.test');
check('school B admin login', r.status === 200, r.text);
r = await call(B, 'GET', '/api/v1/students');
check('school B sees none of school A students', r.status === 200 && r.json?.meta?.total === 0, r.text);
r = await call(B, 'GET', `/api/v1/students/${amina}`);
check("school B cannot fetch A's student by id -> 404", r.status === 404, r.status);
r = await call(B, 'PATCH', `/api/v1/students/${amina}`, { firstName: 'Hacked' });
check("school B cannot modify A's student -> 404", r.status === 404, r.status);
r = await call(B, 'GET', `/api/v1/invoices/${inv._id}`);
check("school B cannot read A's invoice -> 404", r.status === 404, r.status);
r = await call(B, 'POST', '/api/v1/payments', { invoiceId: inv._id, amount: 1, method: 'cash' });
check("school B cannot pay A's invoice -> 404", r.status === 404, r.text);
r = await call(B, 'GET', '/api/v1/users');
check('school B user list contains only its own admin', r.json?.meta?.total === 1, r.text);
r = await call(B, 'GET', '/api/v1/grading-scales');
check('school B has its own (primary) grading scale', r.json?.data?.[0]?.name === 'Primary (A-E)', r.text);
const aCookies = Object.entries(saved.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
r = await probe(B, 'GET', '/api/v1/auth/me', aCookies);
check("school A's session cookie is rejected on school B's host", r.status === 401, r.status);

let guardError;
try { await Student.find({}); } catch (e) { guardError = e; }
check('model-level guard: query without schoolId throws', /Tenant guard/.test(guardError?.message ?? ''), guardError?.message);
guardError = undefined;
try { await Student.findById(amina); } catch (e) { guardError = e; }
check('model-level guard: findById is blocked too', /Tenant guard/.test(guardError?.message ?? ''), guardError?.message);
guardError = undefined;
try { await Student.aggregate([{ $group: { _id: null, n: { $sum: 1 } } }]); } catch (e) { guardError = e; }
check('model-level guard: unscoped aggregate throws', /Tenant guard/.test(guardError?.message ?? ''), guardError?.message);

/* ------------------------------ lifecycle ------------------------------ */
section('Account lifecycle and abuse protection');
r = await call(A, 'PATCH', `/api/v1/users/${teacherId}`, { status: 'inactive' });
check('deactivate teacher', r.status === 200, r.text);
await asUser('teacher@stmarys.test', async (lr) => check('deactivated user cannot log in', lr.status === 401, lr.status));
r = await call(ADMIN, 'PATCH', `/api/v1/platform/schools/${(await call(ADMIN, 'GET', '/api/v1/platform/schools?q=hill')).json.data[0]._id}`, { status: 'suspended' });
check('platform suspends school B', r.status === 200, r.text);
r = await raw(B, 'GET', '/api/v1/auth/me');
check('suspended school is blocked immediately -> 403', r.status === 403, r.status);

jars[A] = { cookies: {}, csrf: null };
const bad = [];
for (let i = 0; i < 5; i++) bad.push((await login(A, 'acc@stmarys.test', 'definitely-wrong-1')).status);
r = await login(A, 'acc@stmarys.test');
check('account locks after 5 failures (even with the right password)', bad.every((s) => s === 401) && r.status === 401, `${bad} / ${r.status}`);

jars[A] = { cookies: {}, csrf: null };
r = await raw(A, 'POST', '/api/v1/auth/login', { email: 'a@b.test', password: 'x' });
check('login without CSRF token -> 403', r.status === 403, r.status);

server.close();
console.log(`\n${pass} passed, ${fail} failed`);
await mongoose.disconnect();
process.exit(fail ? 1 : 0);
