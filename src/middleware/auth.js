import { AppError } from './errorHandler.js';
import { can } from '../config/permissions.js';
import { TtlCache } from '../lib/ttlCache.js';
import { PlatformAdmin, User } from '../models/system.js';

// Account status/role are re-checked against the database at most every 30s, so deactivating a
// user or changing their role takes effect quickly without a DB hit on every request.
const accountCache = new TtlCache({ ttl: 30_000, max: 10_000 });
const cacheKey = (kind, id) => `${kind}:${id}`;

export const invalidateAccount = (kind, id) => accountCache.delete(cacheKey(kind, String(id)));

const destroySession = (req) => new Promise((resolve) => req.session.destroy(() => resolve()));

/** Reads the session. A session only counts when it belongs to THIS host (school or platform). */
export function loadAuth(req, _res, next) {
  const s = req.session?.auth;
  req.auth = null;
  if (s) {
    if (s.kind === 'school' && req.tenant && s.schoolId === req.tenant.id) req.auth = s;
    else if (s.kind === 'platform' && req.isPlatform) req.auth = s;
  }
  next();
}

async function lookupAccount(auth) {
  if (auth.kind === 'platform') return PlatformAdmin.findById(auth.userId).select('status name').lean();
  return User.findOne({ _id: auth.userId, schoolId: auth.schoolId, deletedAt: null }).select('status role name').lean();
}

export async function authenticate(req, _res, next) {
  if (!req.auth) throw new AppError(401, 'Authentication required', { code: 'UNAUTHENTICATED' });

  const key = cacheKey(req.auth.kind, req.auth.userId);
  let account = accountCache.get(key);
  if (account === undefined) {
    account = (await lookupAccount(req.auth)) ?? null;
    accountCache.set(key, account);
  }

  if (!account || account.status !== 'active') {
    await destroySession(req);
    throw new AppError(401, 'Your session is no longer valid', { code: 'UNAUTHENTICATED' });
  }

  req.user = {
    id: req.auth.userId,
    kind: req.auth.kind,
    schoolId: req.auth.schoolId,
    name: account.name,
    role: req.auth.kind === 'platform' ? 'superadmin' : account.role,
  };
  next();
}

export const authorize = (...required) =>
  function authorizeMiddleware(req, _res, next) {
    if (!can(req.user.role, required)) {
      throw new AppError(403, 'You do not have permission to do this', { code: 'FORBIDDEN' });
    }
    next();
  };

/** guard('students:write') => must be logged in to this school AND hold the permission(s). */
export const guard = (...permissions) => [authenticate, authorize(...permissions)];

/** For routes under admin.<base-domain>. */
export const platformGuard = [
  authenticate,
  (req, _res, next) => {
    if (req.user.kind !== 'platform') throw new AppError(403, 'Platform access only', { code: 'FORBIDDEN' });
    next();
  },
];
