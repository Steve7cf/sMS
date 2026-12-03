import { config } from 'dotenv';
import { z } from 'zod';

config({ quiet: true });

const csv = z
    .string()
    .default('')
    .transform((s) => s.split(',').map((v) => v.trim()).filter(Boolean));

const schema = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    HOST: z.string().default('0.0.0.0'),
    MONGO_URI: z.string().min(1, 'MONGO_URI is required'),
    SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
    CSRF_SECRET: z.string().min(32, 'CSRF_SECRET must be at least 32 characters'),
    BASE_DOMAIN: z.string().min(1).default('localhost'),
    // Number of reverse proxies in front of the app (0 = none, 1 = nginx/Cloudflare, ...)
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),
    CORS_EXTRA_ORIGINS: csv,
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).default(10_000),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
    console.error(`Invalid environment configuration:\n${z.prettifyError(parsed.error)}`);
    process.exit(1);
}

export const env = Object.freeze({
    ...parsed.data,
    isProd: parsed.data.NODE_ENV === 'production',
    isTest: parsed.data.NODE_ENV === 'test',
});