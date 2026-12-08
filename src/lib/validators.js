import { z } from 'zod';

// NOTE: do not use .default() in create schemas. In Zod 4, .partial() still applies defaults,
// which would silently reset fields on PATCH. Put defaults in the Mongoose schema instead.

export const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
export const isoDate = z.iso.date().transform((d) => new Date(`${d}T00:00:00.000Z`));
export const personName = z.string().trim().min(1).max(100);
export const shortText = z.string().trim().min(1).max(200);
export const longText = z.string().trim().max(2000);
export const phone = z.string().trim().regex(/^\+?[0-9][0-9\s-]{6,19}$/, 'Invalid phone number');
export const email = z.string().trim().toLowerCase().pipe(z.email());
export const password = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .refine((s) => Buffer.byteLength(s) <= 72, 'Password is too long (72 bytes max)');

/** Whole currency units (suits TZS/KES/UGX). For decimal currencies, store minor units instead. */
export const money = z.number().int().min(0).max(1_000_000_000_000);
export const positiveMoney = z.number().int().min(1).max(1_000_000_000_000);

export const listQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  sort: z.string().regex(/^-?[a-zA-Z]+$/).optional(),
  q: z.string().trim().max(100).optional(),
});

export const paginate = ({ page = 1, limit = 20 }) => ({ page, limit, skip: (page - 1) * limit });
export const pageMeta = ({ page, limit }, total) => ({ page, limit, total, pages: Math.ceil(total / limit) });
