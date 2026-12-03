import { ZodError } from 'zod';
import mongoose from 'mongoose';
import { env } from '../config/env.js';

export class AppError extends Error {
    constructor(status, message, { code = 'APP_ERROR', details } = {}) {
        super(message);
        this.name = 'AppError';
        this.status = status;
        this.code = code;
        this.details = details;
    }
}

const wantsJson = (req) =>
    req.originalUrl.startsWith('/api') || req.accepts(['html', 'json']) === 'json' || req.is('json');

/** Maps any thrown value to a safe { status, code, message, details } shape. */
function normalize(err, { isCsrfError }) {
    if (isCsrfError(err)) return { status: 403, code: 'CSRF_INVALID', message: 'Invalid or missing CSRF token' };
    if (err instanceof AppError) return { status: err.status, code: err.code, message: err.message, details: err.details };
    if (err instanceof ZodError) {
        return {
            status: 400,
            code: 'VALIDATION_ERROR',
            message: 'Invalid input',
            details: err.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
        };
    }
    if (err instanceof mongoose.Error.ValidationError) {
        return { status: 400, code: 'VALIDATION_ERROR', message: 'Invalid input' };
    }
    if (err instanceof mongoose.Error.CastError) return { status: 400, code: 'BAD_ID', message: 'Invalid identifier' };
    if (err?.code === 11000) return { status: 409, code: 'DUPLICATE', message: 'Record already exists' };
    if (err?.type === 'entity.too.large') return { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Request body too large' };
    if (err?.type === 'entity.parse.failed') return { status: 400, code: 'BAD_JSON', message: 'Malformed request body' };

    return { status: 500, code: 'INTERNAL_ERROR', message: 'Something went wrong' };
}

export function notFound(req, res) {
    const body = { success: false, error: { code: 'NOT_FOUND', message: 'Resource not found' } };
    if (wantsJson(req)) return res.status(404).json(body);
    res.status(404).render('pages/error', { status: 404, message: body.error.message }, (renderErr, html) =>
        renderErr ? res.type('text').send(body.error.message) : res.send(html),
    );
}

export const createErrorHandler = ({ isCsrfError }) =>
    // Express identifies error handlers by their 4-argument signature.
    // eslint-disable-next-line no-unused-vars
    (err, req, res, next) => {
        if (res.headersSent) return next(err);

        const { status, code, message, details } = normalize(err, { isCsrfError });

        if (status >= 500) req.log?.error({ err, reqId: req.id }, 'Unhandled error');

        if (wantsJson(req)) {
            return res.status(status).json({
                success: false,
                error: { code, message, ...(details && { details }), requestId: req.id },
                // Stack traces are for development only.
                ...(!env.isProd && status >= 500 && { stack: err.stack }),
            });
        }

        res.status(status).render('pages/error', { status, message }, (renderErr, html) =>
            renderErr ? res.type('text').send(message) : res.send(html),
        );
    };