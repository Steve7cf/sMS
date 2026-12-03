import { randomBytes, randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import express from 'express';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import session from 'express-session';
import MongoStore from 'connect-mongo';
import mongoose from 'mongoose';
import pinoHttp from 'pino-http';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { doubleCsrf } from 'csrf-csrf';

import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { isDbReady } from './config/db.js';
import { sanitizeInput } from './middleware/sanitize.js';
import { tenantResolver, requireTenant, requirePlatform } from './middleware/tenant.js';
import { notFound, createErrorHandler } from './middleware/errorHandler.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SESSION_TTL_S = 8 * 60 * 60;
const REQUEST_ID_RE = /^[\w-]{8,64}$/;

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

const noStore = (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
};

const tooManyRequests = (message) => (req, res) => {
    res.status(429).json({
        success: false,
        error: { code: 'RATE_LIMITED', message, requestId: req.id },
    });
};

/**
 * CORS is deliberately narrow. A school's pages call their own API on the same origin,
 * so no CORS is needed for that. Only explicitly trusted origins (platform site,
 * mobile web, partners) are allowed, and one school's origin can never call another's API.
 */
function corsOptionsDelegate() {
    const allowed = new Set([
        `https://${env.BASE_DOMAIN}`,
        `https://admin.${env.BASE_DOMAIN}`,
        ...env.CORS_EXTRA_ORIGINS,
    ]);
    const devOrigin = /^http:\/\/(?:[a-z0-9-]+\.)?localhost(?::\d+)?$/;

    const options = {
        origin: (origin, cb) => cb(null, !origin || allowed.has(origin) || (!env.isProd && devOrigin.test(origin))),
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
        allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'X-Request-Id'],
        maxAge: 600,
    };

    return (_req, cb) => cb(null, options);
}

/**
 * Auto-mounts feature modules from src/modules/<name>/routes.js.
 * A module exports a default Router and may export:
 *   mountPath: string | string[]  (default: `/<name>` and `/api/v1/<name>`)
 *   scope:     'tenant' | 'platform' | 'public' (default: 'tenant')
 */
async function mountModules(app, modulesDir) {
    let entries;
    try {
        entries = await readdir(modulesDir, { withFileTypes: true });
    } catch (err) {
        if (err.code === 'ENOENT') return [];
        throw err;
    }

    const guards = { tenant: requireTenant, platform: requirePlatform, public: (_req, _res, next) => next() };

    const results = await Promise.allSettled(
        entries
            .filter((e) => e.isDirectory())
            .map(async ({ name }) => {
                const file = path.join(modulesDir, name, 'routes.js');
                const mod = await import(pathToFileURL(file).href);
                const guard = guards[mod.scope ?? 'tenant'];
                if (!guard) throw new Error(`Module "${name}" has an invalid scope "${mod.scope}"`);
                const paths = [mod.mountPath ?? [`/${name}`, `/api/v1/${name}`]].flat();
                app.use(paths, guard, mod.default);
                return name;
            }),
    );

    const mounted = [];
    for (const r of results) {
        if (r.status === 'fulfilled') mounted.push(r.value);
        // A missing routes.js is fine (module still in progress); anything else is a real bug.
        else if (r.reason?.code !== 'ERR_MODULE_NOT_FOUND') throw r.reason;
    }
    return mounted;
}

/* -------------------------------------------------------------------------- */
/* App factory                                                                */
/* -------------------------------------------------------------------------- */

export async function createApp({
    sessionStore,
    tenantLookup,
    isReady = isDbReady,
    modulesDir = path.join(__dirname, 'modules'),
} = {}) {
    const app = express();

    /* ---- Core settings ---- */
    app.disable('x-powered-by');
    app.set('trust proxy', env.TRUST_PROXY); // hops, not `true`: a blanket `true` lets clients spoof their IP
    app.set('case sensitive routing', true);
    app.set('query parser', 'simple');
    app.set('view engine', 'ejs');
    app.set('views', path.join(__dirname, 'views'));
    app.set('view cache', env.isProd);

    /* ---- Request identity, logging, CSP nonce ---- */
    app.use(
        pinoHttp({
            logger,
            genReqId: (req, res) => {
                const incoming = req.headers['x-request-id'];
                const id = typeof incoming === 'string' && REQUEST_ID_RE.test(incoming) ? incoming : randomUUID();
                res.setHeader('X-Request-Id', id);
                return id;
            },
            autoLogging: { ignore: (req) => req.url === '/healthz' || req.url === '/readyz' },
            customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
        }),
    );

    app.use((_req, res, next) => {
        res.locals.cspNonce = randomBytes(16).toString('base64');
        next();
    });

    /* ---- Health probes (cheap, before limiters/tenant/session) ---- */
    app.get('/healthz', noStore, (_req, res) => res.json({ status: 'ok' }));
    app.get('/readyz', noStore, (_req, res) => {
        const ready = isReady();
        res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'unavailable' });
    });

    /* ---- Security headers ---- */
    app.use(
        helmet({
            contentSecurityPolicy: {
                useDefaults: true,
                directives: {
                    'default-src': ["'self'"],
                    'script-src': ["'self'", (_req, res) => `'nonce-${res.locals.cspNonce}'`],
                    'style-src': ["'self'", (_req, res) => `'nonce-${res.locals.cspNonce}'`],
                    'img-src': ["'self'", 'data:'],
                    'object-src': ["'none'"],
                    'base-uri': ["'self'"],
                    'form-action': ["'self'"],
                    'frame-ancestors': ["'none'"],
                    'upgrade-insecure-requests': env.isProd ? [] : null,
                },
            },
            strictTransportSecurity: env.isProd ? { maxAge: 63_072_000, includeSubDomains: true } : false,
            frameguard: { action: 'deny' },
            referrerPolicy: { policy: 'same-origin' },
            crossOriginEmbedderPolicy: false, // enable only if you need cross-origin isolation
        }),
    );

    /* ---- Performance: compression + static files (before session/tenant: no DB/session cost) ---- */
    app.use(compression({ threshold: 1024 }));
    app.use(
        express.static(path.join(__dirname, 'public'), {
            maxAge: env.isProd ? '7d' : 0, // use content-hashed filenames, then raise this and add `immutable`
            index: false,
            dotfiles: 'ignore',
        }),
    );

    /* ---- Abuse protection ---- */
    // In-memory store is per-process. Use rate-limit-redis when running more than one instance.
    app.use(
        rateLimit({
            windowMs: 60_000,
            limit: 300,
            standardHeaders: 'draft-8',
            legacyHeaders: false,
            handler: tooManyRequests('Too many requests, please slow down'),
        }),
    );

    /* ---- CORS (API only) ---- */
    app.use('/api', cors(corsOptionsDelegate()));

    /* ---- Body parsing with strict limits, then sanitizing ---- */
    app.use(express.json({ limit: '100kb', strict: true }));
    app.use(express.urlencoded({ extended: false, limit: '100kb', parameterLimit: 100 }));
    app.use(cookieParser());
    app.use(sanitizeInput);

    /* ---- Multi-tenancy: tenant comes from the host only ---- */
    app.use(tenantResolver({ baseDomain: env.BASE_DOMAIN, lookup: tenantLookup }));

    /* ---- Sessions (cookies are host-only, so a session never crosses schools) ---- */
    app.use(
        session({
            name: env.isProd ? '__Host-sid' : 'sid',
            secret: [env.SESSION_SECRET], // prepend a new secret to rotate without logging everyone out
            resave: false,
            saveUninitialized: false,
            rolling: true,
            store:
                sessionStore ??
                MongoStore.create({
                    client: mongoose.connection.getClient(),
                    ttl: SESSION_TTL_S,
                    touchAfter: 24 * 60 * 60,
                    autoRemove: 'native',
                }),
            cookie: {
                httpOnly: true,
                secure: env.isProd,
                sameSite: 'lax',
                maxAge: SESSION_TTL_S * 1000,
                path: '/',
            },
        }),
    );

    /* ---- CSRF (double-submit, bound to the session) ---- */
    const { doubleCsrfProtection, generateCsrfToken, invalidCsrfTokenError } = doubleCsrf({
        getSecret: () => env.CSRF_SECRET,
        getSessionIdentifier: (req) => req.session.id,
        cookieName: env.isProd ? '__Host-csrf' : 'csrf',
        cookieOptions: { sameSite: 'lax', secure: env.isProd, httpOnly: true, path: '/' },
        size: 32,
        getCsrfTokenFromRequest: (req) => req.headers['x-csrf-token'] ?? req.body?._csrf,
    });

    // The token is generated lazily, only when a template/handler actually reads it. This avoids
    // creating a session (and a store write) for every anonymous request or bot.
    app.use((req, res, next) => {
        let token;
        Object.defineProperty(res.locals, 'csrfToken', {
            enumerable: true,
            get() {
                if (token === undefined) {
                    req.session.csrfBound = true; // persists the session so its id stays stable
                    token = generateCsrfToken(req, res);
                }
                return token;
            },
        });
        next();
    });

    // Requests authenticated with an explicit Bearer token are not exposed to CSRF
    // (browsers never attach that header automatically), so they skip the cookie check.
    app.use((req, res, next) =>
        req.headers.authorization?.startsWith('Bearer ') ? next() : doubleCsrfProtection(req, res, next),
    );

    app.get('/api/v1/csrf-token', noStore, (_req, res) => res.json({ csrfToken: res.locals.csrfToken }));

    /* ---- Credential endpoints: strict limiter, keyed per school AND per IP ---- */
    app.use(
        ['/auth', '/api/v1/auth'],
        rateLimit({
            windowMs: 15 * 60_000,
            limit: 10,
            skip: (req) => req.method !== 'POST',
            skipSuccessfulRequests: true,
            standardHeaders: 'draft-8',
            legacyHeaders: false,
            keyGenerator: (req) => `${req.tenant?.id ?? 'platform'}:${ipKeyGenerator(req.ip)}`,
            handler: tooManyRequests('Too many attempts, try again later'),
        }),
    );

    /* ---- Feature modules ---- */
    const mounted = await mountModules(app, modulesDir);
    logger.info({ modules: mounted }, 'Modules mounted');

    /* ---- Terminal handlers ---- */
    app.use(notFound);
    app.use(
        createErrorHandler({
            isCsrfError: (err) => err === invalidCsrfTokenError || err?.code === 'EBADCSRFTOKEN',
        }),
    );

    return app;
}