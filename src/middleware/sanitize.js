const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_DEPTH = 8;

const isUnsafeKey = (key) => key.startsWith('$') || key.includes('.') || FORBIDDEN_KEYS.has(key);

/** Recursively drops operator-like and prototype-polluting keys. Too-deep input is discarded. */
function clean(value, depth = 0) {
    if (depth > MAX_DEPTH) return undefined;

    if (Array.isArray(value)) return value.map((item) => clean(item, depth + 1));

    if (value !== null && typeof value === 'object') {
        const out = {};
        for (const [key, val] of Object.entries(value)) {
            if (isUnsafeKey(key)) continue;
            out[key] = clean(val, depth + 1);
        }
        return out;
    }

    return value;
}

/**
 * Express 5 makes `req.query` a read-only getter, which breaks libraries that
 * assign to it (e.g. express-mongo-sanitize). We shadow it with a sanitized own property instead.
 */
export function sanitizeInput(req, _res, next) {
    if (req.body && typeof req.body === 'object') req.body = clean(req.body);

    Object.defineProperty(req, 'query', {
        value: clean(req.query),
        writable: true,
        configurable: true,
        enumerable: true,
    });

    next();
}