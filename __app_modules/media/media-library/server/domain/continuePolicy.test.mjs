import { describe, it, expect } from 'vitest';
import { readContinueRules, continueVerdict, BUILT_IN_CONTINUE_RULES } from './continuePolicy.mjs';

const row = (extra = {}) => ({
  startedAt: '2026-12-07T18:45:54.743Z', localTime: '2026-12-07 10:45:54',
  deviceId: 'fleet:livingroom-tv', contentId: 'plex:5', kind: 'movie', context: null, ...extra,
});
// The built-in list rule, written out as a policy file would hold it.
const LIST_PARENT = { from: ['menu', 'program', 'programme', 'watchlist', 'query', 'list'], entry: false, count: 'parent' };
const fromQuery = { initiation: 'queue', launchedFrom: { kind: 'query', id: 'query:tabernacle-songs', name: null } };

describe('readContinueRules', () => {
  it('a policy that lists rules is the whole policy, in its order', () => {
    const rules = readContinueRules({ continue_watching: { rules: [{ device: 'fleet:speaker-*', hours: '20:00-07:00', count: 'history' }] } });
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ device: ['fleet:speaker-*'], count: 'history', hours: { from: 1200, to: 420 } });
  });
  it('the built-in rules can be written out in the policy', () => {
    const rules = readContinueRules({ continue_watching: { rules: [
      { from: ['menu', 'program', 'programme', 'watchlist', 'query', 'list'], entry: false, count: 'parent' },
      { clip: true, count: 'history' },
    ] } });
    expect(rules).toEqual(BUILT_IN_CONTINUE_RULES);
  });
  it('drops a rule with no known count, no matcher or a bad hours range', () => {
    const rules = readContinueRules({ continue_watching: { rules: [
      { device: 'fleet:x', count: 'maybe' }, { count: 'history' }, { device: 'fleet:x', hours: '25:00-03:00', count: 'history' }, 'nope',
      { clip: true, count: 'history' },
    ] } });
    expect(rules).toEqual([{ clip: true, count: 'history' }]);
  });
  it('no policy, an unresolved $ref (null) or one with no valid rule is the built-in policy', () => {
    expect(readContinueRules(null)).toEqual(BUILT_IN_CONTINUE_RULES);
    expect(readContinueRules({ continue_watching: null })).toEqual(BUILT_IN_CONTINUE_RULES);
    expect(readContinueRules({ continue_watching: { rules: 'x' } })).toEqual(BUILT_IN_CONTINUE_RULES);
    expect(readContinueRules({ continue_watching: { rules: [{ count: 'history' }] } })).toEqual(BUILT_IN_CONTINUE_RULES);
  });
});

describe('continueVerdict', () => {
  const rules = readContinueRules(null);

  it('counts a plain pick as itself', () => {
    expect(continueVerdict(row({ context: { surface: 'media', initiation: 'picked' } }), { rules })).toEqual({ count: 'continue', reason: null });
  });
  it('counts a play the ledger does not know as itself', () => {
    expect(continueVerdict(null, { rules, contentId: 'plex:5' })).toEqual({ count: 'continue', reason: null });
  });
  it('offers the list a queued play came from instead of the item', () => {
    expect(continueVerdict(row({ contentId: 'plex:519309#6', context: fromQuery }), { rules })).toEqual({
      count: 'parent', reason: 'from:query', parent: { kind: 'query', id: 'query:tabernacle-songs', name: null },
    });
  });
  it('keeps an item picked at a place in an app (it has an entry point) as itself', () => {
    const context = { surface: 'media', initiation: 'picked', entry: { point: 'browse', section: null, position: 2 }, launchedFrom: { kind: 'menu', id: 'menu:films', name: 'Films' } };
    expect(continueVerdict(row({ context }), { rules }).count).toBe('continue');
  });
  it('still offers the list when a queued play was started from a held queue or moved', () => {
    for (const initiation of ['picked', 'resumed']) {
      expect(continueVerdict(row({ context: { ...fromQuery, initiation } }), { rules }).count).toBe('parent');
    }
  });
  it('leaves a clip with no list context out of carry on', () => {
    expect(continueVerdict(row({ contentId: 'plex:519309#6' }), { rules })).toEqual({ count: 'history', reason: 'clip' });
  });
  it('falls back to history when a parent rule meets a play with no list id', () => {
    const custom = readContinueRules({ continue_watching: { rules: [{ surface: 'phone', count: 'parent' }] } });
    expect(continueVerdict(row({ context: { surface: 'phone' } }), { rules: custom })).toEqual({ count: 'history', reason: 'surface:phone' });
  });

  describe('device and hours', () => {
    const night = readContinueRules({ continue_watching: { rules: [{ device: 'fleet:speaker-*', hours: '20:00-07:00', count: 'history' }] } });
    it('matches a wildcard device inside a range that wraps midnight', () => {
      expect(continueVerdict(row({ deviceId: 'fleet:speaker-red', localTime: '2026-12-07 23:10:00' }), { rules: night }))
        .toEqual({ count: 'history', reason: 'device:fleet:speaker-*' });
      expect(continueVerdict(row({ deviceId: 'fleet:speaker-red', localTime: '2026-12-08 06:59:00' }), { rules: night }).count).toBe('history');
    });
    it('does not match outside the hours or on another device', () => {
      expect(continueVerdict(row({ deviceId: 'fleet:speaker-red', localTime: '2026-12-07 07:00:00' }), { rules: night }).count).toBe('continue');
      expect(continueVerdict(row({ deviceId: 'fleet:office-tv', localTime: '2026-12-07 23:10:00' }), { rules: night }).count).toBe('continue');
    });
    it('does not match an hours rule when the row has no local time', () => {
      expect(continueVerdict(row({ deviceId: 'fleet:speaker-red', localTime: null }), { rules: night }).count).toBe('continue');
    });
  });

  it('names one list whose queued plays count for nothing (a timer\'s queue)', () => {
    const timer = readContinueRules({ continue_watching: { rules: [{ list: 'query:christmas-*', count: 'history' }, LIST_PARENT] } });
    const ambiance = { initiation: 'queue', launchedFrom: { kind: 'query', id: 'query:christmas-ambiance', name: null } };
    expect(continueVerdict(row({ context: ambiance }), { rules: timer })).toEqual({ count: 'history', reason: 'list:query:christmas-ambiance' });
    expect(continueVerdict(row({ context: fromQuery }), { rules: timer }).count).toBe('parent');
  });
  it('lets a household rule win over a built-in one', () => {
    const keep = readContinueRules({ continue_watching: { rules: [{ from: 'query', count: 'continue' }, LIST_PARENT] } });
    expect(continueVerdict(row({ context: fromQuery }), { rules: keep })).toEqual({ count: 'continue', reason: 'from:query' });
  });
  it('matches every listed value of a matcher', () => {
    const rules2 = readContinueRules({ continue_watching: { rules: [{ surface: ['fitness', 'piano'], count: 'history' }] } });
    expect(continueVerdict(row({ context: { surface: 'piano' } }), { rules: rules2 }).count).toBe('history');
  });
});
