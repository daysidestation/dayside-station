import { describe, it, expect } from 'vitest';
import { daysAllow, daysIn } from './dayWords.mjs';
import { QueueService } from './QueueService.mjs';
import { listItemMatchesDay } from './ListPlaybackPolicy.mjs';
import { ItemSelectionService } from './ItemSelectionService.mjs';
import { isShownNow } from './ListVisibility.mjs';
import { conditions } from '../queries/conditions.mjs';

describe('the words for days', () => {
  it.each([
    ['Sunday', ['sun']], ['M', ['mon']], ['Monday', ['mon']], ['mon', ['mon']], ['Th', ['thu']], ['Weekend', ['sat', 'sun']],
    ['T•Th', ['tue', 'thu']], ['tth', ['tue', 'thu']], [['Saturday', 'Fri'], ['sat', 'fri']], [[1, 7], ['mon', 'sun']],
  ])('%j', (days, keys) => {
    expect(daysIn(days)).toEqual({ keys, unknown: [] });
  });

  it('a word nobody knows is named and counts for nothing beside the others; alone it allows no day', () => {
    expect(daysIn(['Sun', 'Someday', null, 'constructor'])).toEqual({ keys: ['sun'], unknown: ['Someday', null, 'constructor'] });
    expect(daysAllow(['Sun', 'Someday'], 'sun')).toBe(true);
    expect(daysAllow(['Sun', 'Someday'], 'mon')).toBe(false);
    expect(daysAllow('Someday', 'sun')).toBe(false);
  });

  it.each([[['']], [' '], [['Sun', '']]])('an empty word is a word nobody knows: %j', (days) => {
    expect(daysIn(days).unknown).toEqual(['']);
    expect(daysAllow(days, 'mon')).toBe(false);
  });

  it.each([undefined, null, '', [], 5])('%j holds no day, so it allows them all', (days) => expect(daysAllow(days, 'wed')).toBe(true));

  // Whatever zone the server is in, one of the two homes has another day.
  const now = new Date('2027-01-03T12:00:00Z');
  it.each([
    ['Pacific/Kiritimati', 'Monday', true], ['Pacific/Kiritimati', ['Sun', 'Someday'], false], ['Pacific/Kiritimati', 'M•W', true], ['Pacific/Kiritimati', 'weekend', false], ['Pacific/Kiritimati', [7], false],
    ['Pacific/Honolulu', 'Monday', false], ['Pacific/Honolulu', ['Sun', 'Someday'], true], ['Pacific/Honolulu', 'M•W', false], ['Pacific/Honolulu', 'weekend', true], ['Pacific/Honolulu', [7], true],
  ])('in %s menus, programs, the queue and queries agree on %j', (timeZone, days, holds) => {
    const ctx = { now, timeZone };
    const today = timeZone === 'Pacific/Kiritimati' ? 'mon' : 'sun';
    expect([
      isShownNow({ show_when: { days } }, ctx), listItemMatchesDay({ days }, today),
      QueueService.filterByDayOfWeek([{ days }], now, timeZone).length === 1,
      ItemSelectionService.applyFilter([{ days }], 'days', ctx).length === 1, conditions.holds({ type: 'days', days }, ctx).holds,
    ]).toEqual([holds, holds, holds, holds, holds]);
  });
});
