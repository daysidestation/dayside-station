import { describe, it, expect } from 'vitest';
import {
  normalizeRewardEpisodes, setsForChild, orderSetEpisodes, eligibleEpisodes, rewardCapability,
} from './rewardEpisodes.mjs';

const S = { id: 'classic', pick: 'free_pick', sources: [{ show: 'plex:1' }] };
const ep = (s, e) => ({ id: `p:s${s}e${e}`, title: `t${s}${e}`, thumbnail: null, duration: 60, seasonIndex: s, episodeIndex: e });

describe('normalizeRewardEpisodes', () => {
  it('defaults when absent', () => {
    expect(normalizeRewardEpisodes(null)).toEqual({ enabled: true, earnOnNoWorkDay: false, sets: [], overrides: {} });
    expect(normalizeRewardEpisodes(undefined).sets).toEqual([]);
  });
  it('enabled defaults true, honours false, rejects non-boolean', () => {
    expect(normalizeRewardEpisodes({ sets: [] }).enabled).toBe(true);
    expect(normalizeRewardEpisodes({ enabled: true }).enabled).toBe(true);
    expect(normalizeRewardEpisodes({ enabled: false, sets: [S] }).enabled).toBe(false);
    expect(() => normalizeRewardEpisodes({ enabled: 'no' })).toThrow(/enabled/);
  });
  it('maps snake_case to camelCase shape', () => {
    const c = normalizeRewardEpisodes({
      earn_on_no_work_day: true,
      sets: [
        { id: 'a', label: 'A', pick: 'in_order', sources: [{ show: 'plex:1', exclude: ['plex:9'] }, { episodes: ['plex:2'] }] },
        { id: 'b', pick: 'free_pick', sources: [{ show: 'plex:3' }] },
      ],
    });
    expect(c.earnOnNoWorkDay).toBe(true);
    expect(c.sets[0]).toEqual({ id: 'a', label: 'A', pick: 'in_order', sources: [
      { kind: 'show', show: 'plex:1', exclude: ['plex:9'] }, { kind: 'episodes', episodes: ['plex:2'] }] });
    expect(c.sets[1].label).toBe('b');
    expect(c.sets[1].sources[0]).toEqual({ kind: 'show', show: 'plex:3', exclude: [] });
  });
  it('rejects bad pick', () => {
    expect(() => normalizeRewardEpisodes({ sets: [{ id: 'x', pick: 'random', sources: [{ show: 'plex:1' }] }] }))
      .toThrow(/reward_episodes\.sets\[0\]\.pick/);
  });
  it('rejects empty sources', () => {
    expect(() => normalizeRewardEpisodes({ sets: [{ id: 'x', pick: 'free_pick', sources: [] }] })).toThrow(/sources/);
  });
  it('rejects unknown override set', () => {
    expect(() => normalizeRewardEpisodes({ overrides: { 'child-a': ['nope'] }, sets: [S] })).toThrow(/overrides\.child-a/);
  });
  it('rejects source with both or neither of show/episodes', () => {
    expect(() => normalizeRewardEpisodes({ sets: [{ ...S, sources: [{ show: 'plex:1', episodes: ['plex:2'] }] }] }))
      .toThrow(/reward_episodes\.sets\[0\]\.sources\[0\]/);
    expect(() => normalizeRewardEpisodes({ sets: [{ ...S, sources: [{}] }] }))
      .toThrow(/reward_episodes\.sets\[0\]\.sources\[0\]/);
  });
  it('rejects duplicate override ids, non-boolean flag, blank id part, and copies defaults', () => {
    expect(() => normalizeRewardEpisodes({ overrides: { 'child-a': ['classic', 'classic'] }, sets: [S] }))
      .toThrow(/overrides\.child-a/);
    expect(() => normalizeRewardEpisodes({ earn_on_no_work_day: 'yes', sets: [S] })).toThrow(/earn_on_no_work_day/);
    expect(() => normalizeRewardEpisodes({ sets: [{ ...S, sources: [{ show: 'plex: ' }] }] })).toThrow(TypeError);
    const c = normalizeRewardEpisodes({ sets: [S] });
    expect(setsForChild(c, 'x')).not.toBe(c.sets);
  });
  it('rejects malformed ids and duplicate set ids', () => {
    expect(() => normalizeRewardEpisodes({ sets: [{ ...S, sources: [{ show: 'nocolon' }] }] })).toThrow(TypeError);
    expect(() => normalizeRewardEpisodes({ sets: [{ ...S, sources: [{ episodes: ['plex:1', ''] }] }] }))
      .toThrow(/episodes\[1\]/);
    expect(() => normalizeRewardEpisodes({ sets: [S, S] })).toThrow(/reward_episodes\.sets\[1\]\.id/);
  });
});

describe('setsForChild', () => {
  const cfg = normalizeRewardEpisodes({
    overrides: { 'child-a': ['classic'] },
    sets: [{ id: 'cartoons', pick: 'free_pick', sources: [{ show: 'plex:2' }] }, S],
  });
  it('uses override', () => expect(setsForChild(cfg, 'child-a').map(s => s.id)).toEqual(['classic']));
  it('defaults to all', () => expect(setsForChild(cfg, 'child-b').map(s => s.id)).toEqual(['cartoons', 'classic']));
});

describe('orderSetEpisodes', () => {
  const mk = (sources) => normalizeRewardEpisodes({ sets: [{ id: 'x', pick: 'free_pick', sources }] }).sets[0];
  it('sorts show episodes', () => {
    expect(orderSetEpisodes(mk([{ show: 'plex:1' }]), { 0: [ep(2, 1), ep(1, 2), ep(1, 1)] }).map(e => e.id))
      .toEqual(['p:s1e1', 'p:s1e2', 'p:s2e1']);
  });
  it('applies exclusions', () => {
    expect(orderSetEpisodes(mk([{ show: 'plex:1', exclude: ['p:s1e1'] }]), { 0: [ep(1, 1), ep(1, 2)] }).map(e => e.id))
      .toEqual(['p:s1e2']);
  });
  it('keeps listed order, config source order, first-position dedupe, missing sources', () => {
    const set = mk([{ episodes: ['a', 'b'].map(x => `plex:${x}`) }, { show: 'plex:1' }, { show: 'plex:2' }]);
    const a = { ...ep(9, 9), id: 'plex:a' }, b = { ...ep(9, 8), id: 'plex:b' };
    const extra = { ...ep(9, 7), id: 'plex:zzz' };
    const out = orderSetEpisodes(set, { 0: [b, extra, a], 1: [ep(1, 1), a] });
    expect(out.map(e => e.id)).toEqual(['plex:a', 'plex:b', 'p:s1e1']);
  });
  it('explicit list skips ids that did not resolve', () => {
    const set = mk([{ episodes: ['plex:a', 'plex:gone', 'plex:b'] }]);
    expect(orderSetEpisodes(set, { 0: [{ ...ep(1, 1), id: 'plex:b' }, { ...ep(1, 2), id: 'plex:a' }] }).map(e => e.id))
      .toEqual(['plex:a', 'plex:b']);
  });
  it('null indexes sort last', () => {
    const n = { ...ep(1, 1), id: 'p:n', seasonIndex: null, episodeIndex: null };
    expect(orderSetEpisodes(mk([{ show: 'plex:1' }]), { 0: [n, ep(1, 2)] }).map(e => e.id)).toEqual(['p:s1e2', 'p:n']);
  });
});

describe('eligibleEpisodes', () => {
  const ordered = [ep(1, 1), ep(1, 2), ep(2, 1)];
  const inOrder = { pick: 'in_order' }, free = { pick: 'free_pick' };
  it('free_pick returns all', () => expect(eligibleEpisodes(free, ordered, ['p:s1e1'])).toEqual(ordered));
  it('in_order first unclaimed', () => expect(eligibleEpisodes(inOrder, ordered, ['p:s1e1']).map(e => e.id)).toEqual(['p:s1e2']));
  it('wraps', () => expect(eligibleEpisodes(inOrder, ordered, ['p:s1e1', 'p:s1e2', 'p:s2e1']).map(e => e.id)).toEqual(['p:s1e1']));
  it('empty', () => { expect(eligibleEpisodes(inOrder, [], [])).toEqual([]); expect(eligibleEpisodes(free, [], [])).toEqual([]); });
});

describe('rewardCapability', () => {
  it('chooses by earnOnNoWorkDay', () => {
    expect(rewardCapability(normalizeRewardEpisodes({ earn_on_no_work_day: true, sets: [S] }))).toBe('fitness.reward-episode.any-day');
    expect(rewardCapability(normalizeRewardEpisodes({ sets: [S] }))).toBe('fitness.reward-episode');
  });
});
