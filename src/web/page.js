import { ACCENTS } from '../config/accents.js';
import { env } from '../config/env.js';
import { can } from '../config/permissions.js';
import { authenticate } from '../middleware/auth.js';
import { SchoolSettings } from '../models/system.js';

const ROLE_LABEL = {
  admin: 'Administrator',
  headteacher: 'Head teacher',
  teacher: 'Teacher',
  accountant: 'Accountant',
  parent: 'Parent',
  student: 'Student',
  superadmin: 'Platform admin',
};

const SECTIONS = [
  { href: '/', label: 'Overview', any: ['dashboard:read', 'announcements:read'] },
  { href: '/academic', label: 'Academic', any: ['academic-years:read', 'terms:read', 'classes:read', 'subjects:read', 'class-subjects:read'] },
  { href: '/people', label: 'People', any: ['students:read', 'staff:read', 'users:read'] },
  { href: '/attendance', label: 'Attendance', any: ['attendance:read'] },
  { href: '/assessment', label: 'Assessment', any: ['grading-scales:read', 'exams:read', 'results:read'] },
  { href: '/finance', label: 'Finance', any: ['fee-structures:read', 'invoices:read', 'payments:read'] },
  { href: '/notices', label: 'Notices', any: ['announcements:read'] },
  { href: '/audit', label: 'Audit', any: ['audit:read'] },
  { href: '/settings', label: 'Settings', any: ['settings:read'] },
];

const portSuffix = env.isProd || env.PORT === 80 || env.PORT === 443 ? '' : `:${env.PORT}`;
const proto = env.isProd ? 'https' : 'http';

export const schoolHost = (subdomain) => `${subdomain}.${env.BASE_DOMAIN}${portSuffix}`;
export const schoolUrl = (subdomain) => `${proto}://${schoolHost(subdomain)}`;

export const classLabel = (row) => (row ? (row.stream ? `${row.name} ${row.stream}` : row.name) : '');
export const personName = (row) => (row ? [row.firstName, row.middleName, row.lastName].filter(Boolean).join(' ') : '');

export function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

export function formatWhen(value, timeZone) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: timeZone || 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatMoney(amount, currency) {
  const value = Number(amount || 0);
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency || 'TZS', maximumFractionDigits: 0 }).format(value);
  } catch {
    return `${currency || ''} ${value}`;
  }
}

export function todayIso(timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

const byId = (rows) => Object.fromEntries(rows.map((row) => [String(row._id), row]));

export { byId };

function run(middleware, req, res) {
  return new Promise((resolve, reject) => {
    Promise.resolve(middleware(req, res, (err) => (err ? reject(err) : resolve()))).catch(reject);
  });
}

export async function prepare(req, res) {
  let accent = 'blue';
  let brand = 'Schools';
  let motto = '';
  let currency = 'TZS';
  let timezone = 'UTC';
  let settings = null;

  if (req.isPlatform) brand = 'Platform';
  else if (req.tenant) {
    settings = await SchoolSettings.findOne({ schoolId: req.tenant.id })
      .select('displayName motto accent currency timezone locale address phone email invoicePrefix receiptPrefix logoUrl')
      .lean();
    if (settings?.accent && ACCENTS[settings.accent]) accent = settings.accent;
    brand = settings?.displayName || req.tenant.name;
    motto = settings?.motto || '';
    currency = settings?.currency || 'TZS';
    timezone = settings?.timezone || 'UTC';
  }

  const notice = typeof req.query.notice === 'string' ? req.query.notice.replace(/\s+/g, ' ').slice(0, 180) : '';

  Object.assign(res.locals, {
    accent,
    accents: Object.entries(ACCENTS).map(([id, item]) => ({ id, label: item.label })),
    brand,
    motto,
    currency,
    timezone,
    settings,
    title: brand,
    user: null,
    nav: [],
    useCsrf: false,
    isPlatform: Boolean(req.isPlatform),
    isSchool: Boolean(req.tenant),
    platformUrl: schoolUrl('admin'),
    schoolHost,
    schoolUrl,
    allow: () => false,
    notice,
    classLabel,
    personName,
    ymd: formatDate,
    when: (value) => formatWhen(value, timezone),
    money: (amount) => formatMoney(amount, currency),
    roleLabel: (role) => ROLE_LABEL[role] || role || '',
  });
}

async function signIn(req, res) {
  try {
    await run(authenticate, req, res);
  } catch (err) {
    if (err?.status === 401) {
      res.redirect('/login');
      return false;
    }
    throw err;
  }
  res.locals.user = req.user;
  res.locals.useCsrf = true;
  res.locals.allow = (perm) => can(req.user.role, [perm]);
  return true;
}

export async function enterSchool(req, res) {
  await prepare(req, res);
  if (!req.tenant) {
    res.status(404).render('pages/error', { status: 404, message: 'Open this page on a school address.' });
    return false;
  }
  if (!(await signIn(req, res))) return false;
  res.locals.nav = SECTIONS.filter((item) => item.any.some((perm) => can(req.user.role, [perm]))).map((item) => ({
    href: item.href,
    label: item.label,
    current: item.href === '/' ? req.path === '/' : req.path === item.href,
  }));
  return true;
}

export async function enterPlatform(req, res) {
  await prepare(req, res);
  if (!req.isPlatform) {
    res.status(404).render('pages/error', { status: 404, message: 'The platform lives on the admin address.' });
    return false;
  }
  if (!(await signIn(req, res))) return false;
  res.locals.nav = [{ href: '/', label: 'Schools', current: req.path === '/' }];
  return true;
}
