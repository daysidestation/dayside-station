import { describe, it, expect } from 'vitest';
import { daysAllow, daysIn } from './dayWords.mjs';
import { QueueService } from './QueueService.mjs';
import { listItemMatchesDay } from './ListPlaybackPolicy.mjs';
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

  it.each([undefined, null, '', [], 5])('%j holds no day, so it allows them all', (days) => expect(daysAllow(days, 'wed')).toBe(true));

  // Late on a Sunday at home, already Monday for a server on UTC.
  it.each([['Monday', false], [['Sun', 'Someday'], true], ['M•W', false], ['weekend', true], [[7], true]])(
    'menus, programs, the queue and queries agree on %j, in the household\'s own time', (days, holds) => {
      const ctx = { now: new Date('2027-01-04T06:30:00Z'), timeZone: 'America/Los_Angeles' };
      expect([
        isShownNow({ show_when: { days } }, ctx), listItemMatchesDay({ days }, 'sun'),
        QueueService.filterByDayOfWeek([{ days }], ctx.now, ctx.timeZone).length === 1, conditions.holds({ type: 'days', days }, ctx).holds,
      ]).toEqual([holds, holds, holds, holds]);
    });
});
