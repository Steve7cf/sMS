/**
 * Starting points for new schools. Every value is copied into the school's own data,
 * and the school can edit all of it afterwards. Verify against current national rules before relying on it.
 */
const settings = { currency: 'TZS', locale: 'en', timezone: 'Africa/Dar_es_Salaam' };

export const PRESETS = Object.freeze({
  'tz-secondary': {
    settings,
    grading: {
      name: 'Secondary (A-F)',
      passMark: 30,
      boundaries: [
        { min: 75, grade: 'A', points: 1, remark: 'Excellent' },
        { min: 65, grade: 'B', points: 2, remark: 'Very good' },
        { min: 45, grade: 'C', points: 3, remark: 'Good' },
        { min: 30, grade: 'D', points: 4, remark: 'Satisfactory' },
        { min: 0, grade: 'F', points: 5, remark: 'Fail' },
      ],
    },
  },
  'tz-primary': {
    settings,
    grading: {
      name: 'Primary (A-E)',
      passMark: 21,
      boundaries: [
        { min: 81, grade: 'A', points: 1, remark: 'Excellent' },
        { min: 61, grade: 'B', points: 2, remark: 'Very good' },
        { min: 41, grade: 'C', points: 3, remark: 'Good' },
        { min: 21, grade: 'D', points: 4, remark: 'Satisfactory' },
        { min: 0, grade: 'E', points: 5, remark: 'Fail' },
      ],
    },
  },
  blank: {
    settings: { currency: 'USD', locale: 'en', timezone: 'UTC' },
    grading: {
      name: 'Percentage bands',
      passMark: 50,
      boundaries: [
        { min: 80, grade: 'A', points: 4, remark: 'Excellent' },
        { min: 70, grade: 'B', points: 3, remark: 'Good' },
        { min: 60, grade: 'C', points: 2, remark: 'Fair' },
        { min: 50, grade: 'D', points: 1, remark: 'Pass' },
        { min: 0, grade: 'F', points: 0, remark: 'Fail' },
      ],
    },
  },
});
