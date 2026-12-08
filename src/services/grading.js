import { AppError } from '../middleware/errorHandler.js';

const round2 = (n) => Math.round(n * 100) / 100;
export { round2 };

/** Picks the grade whose `min` is the highest one the percentage still reaches. */
export function gradeFor(scale, percentage) {
  const sorted = [...scale.boundaries].sort((a, b) => b.min - a.min);
  return sorted.find((b) => percentage >= b.min) ?? sorted.at(-1);
}

export function validateBoundaries(boundaries) {
  const mins = boundaries.map((b) => b.min);
  if (new Set(mins).size !== mins.length) {
    throw new AppError(422, 'Each grade boundary must have a different minimum mark', { code: 'INVALID_GRADING_SCALE' });
  }
  if (!mins.includes(0)) {
    throw new AppError(422, 'The scale must include a boundary starting at 0 so every mark gets a grade', {
      code: 'INVALID_GRADING_SCALE',
    });
  }
}

/** Competition ranking: equal totals share a position (1, 2, 2, 4). `rows` must be sorted by total desc. */
export function withPositions(rows) {
  let lastTotal = null;
  let lastPosition = 0;
  return rows.map((row, i) => {
    if (row.total !== lastTotal) {
      lastPosition = i + 1;
      lastTotal = row.total;
    }
    return { ...row, position: lastPosition };
  });
}
