import { logger } from '../config/logger.js';
import { AuditLog } from '../models/system.js';

const SENSITIVE = /password|token|secret/i;

const redact = (changes) =>
  changes && typeof changes === 'object'
    ? Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, SENSITIVE.test(k) ? '[REDACTED]' : v]))
    : changes;

/** Records who changed what. Never throws: an audit failure must not fail the user's request. */
export async function audit(req, { action, entity, entityId, changes }) {
  const entry = { action, entity, entityId, userId: req.user?.id, role: req.user?.role, requestId: req.id, ip: req.ip };

  if (!req.tenant) {
    logger.info({ audit: entry, changes: redact(changes) }, 'platform audit');
    return;
  }

  try {
    await AuditLog.create({ ...entry, schoolId: req.tenant.id, changes: redact(changes) });
  } catch (err) {
    req.log?.error({ err, entry }, 'Failed to write audit log');
  }
}
