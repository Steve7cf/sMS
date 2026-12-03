import { School } from '../models/School.js';

const SUBDOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const RESERVED = new Set(['www', 'admin', 'api', 'app', 'static', 'cdn', 'mail']);
const TTL_MS = 60_000;
const MAX_ENTRIES = 5_000;

/** Small TTL cache; negative results are cached too so unknown hosts can't hammer the DB. */
class TtlCache {
    #map = new Map();

    get(key) {
        const hit = this.#map.get(key);
        if (!hit) return undefined;
        if (hit.expires < Date.now()) {
            this.#map.delete(key);
            return undefined;
        }
        return hit.value;
    }

    set(key, value, ttl = TTL_MS) {
        if (this.#map.size >= MAX_ENTRIES) this.#map.delete(this.#map.keys().next().value);
        this.#map.set(key, { value, expires: Date.now() + ttl });
    }

    delete(key) {
        this.#map.delete(key);
    }
}

export const tenantCache = new TtlCache();

const defaultLookup = async (subdomain) =>
    School.findOne({ subdomain }).select('name subdomain status plan features').lean();

/**
 * Resolves the school from the request host: stmarys.example.com -> "stmarys".
 * The tenant comes ONLY from the host, never from client-supplied body/query fields.
 */
export function tenantResolver({ baseDomain, lookup = defaultLookup }) {
    const suffix = `.${baseDomain}`;

    return async (req, res, next) => {
        const host = req.hostname?.toLowerCase() ?? '';
        req.tenant = null;

        // Platform root (marketing site) or bare localhost.
        if (host === baseDomain) return next();

        if (!host.endsWith(suffix)) return res.status(404).type('text').send('Unknown host');

        const sub = host.slice(0, -suffix.length);

        // Platform area (super-admin); authorization is enforced in its routes.
        if (sub === 'admin') {
            req.isPlatform = true;
            return next();
        }

        if (!SUBDOMAIN_RE.test(sub) || RESERVED.has(sub)) {
            return res.status(404).type('text').send('School not found');
        }

        let school = tenantCache.get(sub);
        if (school === undefined) {
            school = (await lookup(sub)) ?? null;
            tenantCache.set(sub, school);
        }

        if (!school) return res.status(404).type('text').send('School not found');
        if (school.status !== 'active') return res.status(403).type('text').send('This school account is suspended');

        req.tenant = Object.freeze({ ...school, id: String(school._id) });
        res.locals.tenant = req.tenant;
        next();
    };
}

/** Route guards used when mounting modules (see mountModules in app.js). */
export const requireTenant = (req, res, next) =>
    req.tenant ? next() : res.status(404).type('text').send('Not found');

export const requirePlatform = (req, res, next) =>
    req.isPlatform ? next() : res.status(404).type('text').send('Not found');