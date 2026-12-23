import { describe, expect, it } from 'vitest';
import { dateOf, dayOffset } from '../../../tools/config/demo/content.mjs';

describe('dates written against today', () => {
  it.each([
    ['today', '2026-03-01'], ['yesterday', '2026-02-28'], ['tomorrow', '2026-03-02'],
    ['1 day ago', '2026-02-28'], ['3 days ago', '2026-02-26'], ['in 2 days', '2026-03-03'],
  ])('reads "%s"', (written, date) => { expect(dateOf(written, '2026-03-01')).toBe(date); });

  it.each(['2026-03-01', 'days ago', 'soon', undefined])('refuses %s', (written) => {
    expect(() => dayOffset(written)).toThrow('Not a relative date');
  });
});
