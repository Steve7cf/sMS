import mongoose from 'mongoose';
import { AppError } from '../middleware/errorHandler.js';

/** Mongoose runs with sanitizeFilter, so operators we write ourselves must be marked trusted. */
export const T = mongoose.trusted;

export const toOid = (id) => new mongoose.Types.ObjectId(String(id));

export const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Prefix match (can use an index), case-insensitive. */
export const prefixRegex = (q) => new RegExp(`^${escapeRegex(q)}`, 'i');

export const stripUndefined = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));

/** Throws 422 unless a live document with this id exists in this school. */
export async function assertExists(Model, id, schoolId, label) {
  if (!id) return;
  const found = await Model.exists({ _id: id, schoolId, deletedAt: null });
  if (!found) throw new AppError(422, `${label} not found`, { code: 'REFERENCE_NOT_FOUND' });
}

/** Throws 422 unless every id exists. */
export async function assertAllExist(Model, ids, schoolId, label) {
  const unique = [...new Set(ids.map(String))];
  if (unique.length === 0) return;
  const count = await Model.countDocuments({ _id: T({ $in: unique }), schoolId, deletedAt: null });
  if (count !== unique.length) throw new AppError(422, `One or more ${label} not found`, { code: 'REFERENCE_NOT_FOUND' });
}
