import { Counter } from '../models/system.js';

/**
 * Atomically reserves `by` numbers for a school and returns the LAST one reserved
 * (so the reserved range is [last - by + 1, last]).
 */
export async function nextSequence(schoolId, key, by = 1) {
  for (let attempt = 0; ; attempt++) {
    try {
      const doc = await Counter.findOneAndUpdate(
        { schoolId, key },
        { $inc: { seq: by } },
        { upsert: true, returnDocument: 'after', lean: true },
      );
      return doc.seq;
    } catch (err) {
      // Two first-ever requests can race on the upsert; the loser retries.
      if (err?.code !== 11000 || attempt >= 2) throw err;
    }
  }
}

export const padded = (prefix, n, width = 5) => `${prefix}${String(n).padStart(width, '0')}`;
