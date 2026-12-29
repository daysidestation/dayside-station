import { ValidationError } from '#domains/core/errors/index.mjs';

/** Monday through Sunday, independent of the number of hours in a local day. */
export function studyWeek(day) {
  const date = new Date(typeof day === 'string' ? day : NaN);
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== day || !/^[1-9]\d{3}-/.test(day)) {
    throw new ValidationError('Invalid study day', { code: 'invalid_study_day' });
  }
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  const monday = date.valueOf();
  return Array.from({ length: 7 }, (_, i) => new Date(monday + i * 86400000).toISOString().slice(0, 10));
}
