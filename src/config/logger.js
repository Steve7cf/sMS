import pino from 'pino';
import { env } from './env.js';

export const logger = pino({
    level: env.LOG_LEVEL,
    base: { service: 'sms-api' },
    timestamp: pino.stdTimeFunctions.isoTime,
    // Never let credentials or session identifiers reach the logs.
    redact: {
        paths: [
            'req.headers.authorization',
            'req.headers.cookie',
            'res.headers["set-cookie"]',
            'req.body.password',
            'req.body.token',
            '*.password',
            '*.passwordHash',
        ],
        censor: '[REDACTED]',
    },
});