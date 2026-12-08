import { env } from './env.js';

export const SESSION_COOKIE = env.isProd ? '__Host-sid' : 'sid';
export const CSRF_COOKIE = env.isProd ? '__Host-csrf' : 'csrf';

export const ROLES = Object.freeze(['admin', 'headteacher', 'teacher', 'accountant', 'parent', 'student']);
