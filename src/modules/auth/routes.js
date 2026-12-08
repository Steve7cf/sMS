import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler.js';
import { authenticate, invalidateAccount } from '../../middleware/auth.js';
import { SESSION_COOKIE } from '../../config/constants.js';
import { ROLE_PERMISSIONS } from '../../config/permissions.js';
import { email, password } from '../../lib/validators.js';
import { hashPassword, verifyPassword } from '../../lib/passwords.js';
import { ok } from '../../lib/respond.js';
import { audit } from '../../services/audit.js';
import { PlatformAdmin, User } from '../../models/system.js';

export const mountPath = '/api/v1/auth';
export const scope = 'public'; // works on school hosts and on admin.<domain>; rejects anything else itself

const MAX_FAILED_LOGINS = 5;
const LOCK_MS = 15 * 60_000;
const BAD_LOGIN = () =>
  new AppError(401, 'Invalid credentials, or the account is temporarily locked', { code: 'INVALID_CREDENTIALS' });

const loginSchema = z.object({ email, password: z.string().min(1).max(200) });
const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(200), newPassword: password });

const promisify = (fn) => new Promise((resolve, reject) => fn((err) => (err ? reject(err) : resolve())));

/** Which account collection applies to this host. */
function accountContext(req) {
  if (req.isPlatform) return { kind: 'platform', Model: PlatformAdmin, scope: {} };
  if (req.tenant) return { kind: 'school', Model: User, scope: { schoolId: req.tenant.id, deletedAt: null } };
  throw new AppError(404, 'Not found', { code: 'NOT_FOUND' });
}

async function attemptLogin({ Model, scope }, emailAddress, plain) {
  const account = await Model.findOne({ ...scope, email: emailAddress }).select('+passwordHash').lean();
  const usable = account && account.status === 'active';
  const matches = await verifyPassword(plain, usable ? account.passwordHash : null); // constant-ish time either way
  const byId = { _id: account?._id, ...scope };

  if (!usable) return null;

  if (!matches) {
    await Model.updateOne(byId, { $inc: { failedLogins: 1 } });
    const updated = await Model.findOne(byId).select('failedLogins').lean();
    if (updated && updated.failedLogins >= MAX_FAILED_LOGINS) {
      await Model.updateOne(byId, { $set: { lockUntil: new Date(Date.now() + LOCK_MS), failedLogins: 0 } });
    }
    return null;
  }

  if (account.lockUntil && account.lockUntil > new Date()) return null; // locked: same response as a wrong password

  await Model.updateOne(byId, { $set: { failedLogins: 0, lockUntil: null, lastLoginAt: new Date() } });
  return account;
}

/** New session id on every login/password change (prevents session fixation). */
async function startSession(req, ctx, account) {
  await promisify((cb) => req.session.regenerate(cb));
  req.session.auth = {
    kind: ctx.kind,
    userId: String(account._id),
    schoolId: req.tenant?.id ?? null,
  };
  await promisify((cb) => req.session.save(cb));
  invalidateAccount(ctx.kind, account._id);
}

const router = Router();

router.post('/login', async (req, res) => {
  const ctx = accountContext(req);
  const { email: emailAddress, password: plain } = loginSchema.parse(req.body);

  const account = await attemptLogin(ctx, emailAddress, plain);
  if (!account) throw BAD_LOGIN();

  await startSession(req, ctx, account);
  req.user = { id: String(account._id), role: account.role ?? 'superadmin' };
  await audit(req, { action: 'login', entity: 'auth', entityId: account._id });

  ok(res, {
    user: { id: String(account._id), name: account.name, email: account.email, role: account.role ?? 'superadmin' },
    mustChangePassword: Boolean(account.mustChangePassword),
    // The session id changed, so the old CSRF token is invalid: use this one from now on.
    csrfToken: res.locals.csrfToken,
  });
});

router.post('/logout', async (req, res) => {
  await promisify((cb) => req.session.destroy(cb));
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  ok(res, { loggedOut: true });
});

router.get('/me', authenticate, (req, res) => {
  ok(res, {
    id: req.user.id,
    name: req.user.name,
    role: req.user.role,
    kind: req.user.kind,
    school: req.tenant && { name: req.tenant.name, subdomain: req.tenant.subdomain },
    permissions: ROLE_PERMISSIONS[req.user.role] ?? [],
  });
});

router.post('/change-password', authenticate, async (req, res) => {
  const ctx = accountContext(req);
  const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);

  const account = await ctx.Model.findOne({ _id: req.user.id, ...ctx.scope }).select('+passwordHash').lean();
  if (!account || !(await verifyPassword(currentPassword, account.passwordHash))) {
    throw new AppError(401, 'Current password is incorrect', { code: 'INVALID_CREDENTIALS' });
  }
  if (currentPassword === newPassword) {
    throw new AppError(400, 'Choose a password different from the current one', { code: 'SAME_PASSWORD' });
  }

  await ctx.Model.updateOne(
    { _id: account._id, ...ctx.scope },
    { $set: { passwordHash: await hashPassword(newPassword), mustChangePassword: false } },
  );
  await audit(req, { action: 'change-password', entity: 'auth', entityId: account._id });
  await startSession(req, ctx, account);

  ok(res, { changed: true, csrfToken: res.locals.csrfToken });
});

export default router;
