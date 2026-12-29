// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { YamlContestResultsStore } from "./YamlContestResultsStore.mjs";

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const WEEK = '2027-01-04';
const AT = '2027-01-09T20:00:00.000Z';

describe('YamlContestResultsStore', () => {
  let root;
  let store;
  const file = () => path.join(root, 'economy', 'contest-results', `${WEEK}.yml`);
  const put = (text) => { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file(), text); };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'contest-results-'));
    store = new YamlContestResultsStore({ configService: { getHouseholdPath: (rel) => path.join(root, rel) }, clock: () => new Date(AT), logger: quiet });
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('checks the weekly cap under the write lock and permits idempotent retries', async () => {
    const first = { week: WEEK, ruleId: 'a', contest: 'race', winners: ['a', 'b'], gemLimit: 1 };
    const second = { ...first, ruleId: 'b', contest: 'chess', winners: ['b'] };
    const results = await Promise.allSettled([store.decide(first), store.decide(second)]);
    expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(await store.decide(first)).toEqual(results[0].value);
    expect((await store.decide({ ...second, winners: ['c'] })).winners).toEqual(['c']);
  });

  it('a week with no file reads as an empty map, and reading writes nothing', async () => {
    expect(await store.week(WEEK)).toEqual({});
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it('decide writes the winners once; a later decide returns the first record', async () => {
    const first = await store.decide({ week: WEEK, ruleId: 'gem-rings', winners: ['kid-a'] });
    expect(first).toEqual({ ruleId: 'gem-rings', winners: ['kid-a'], at: AT });
    expect(await store.decide({ week: WEEK, ruleId: 'gem-rings', winners: ['kid-b'] })).toEqual(first);
    await store.decide({ week: WEEK, ruleId: 'gem-race', winners: ['kid-b', 'kid-c'] });
    const both = { 'gem-rings': { winners: ['kid-a'], at: AT }, 'gem-race': { winners: ['kid-b', 'kid-c'], at: AT } };
    expect(await store.week(WEEK)).toEqual(both);
    expect(yaml.load(fs.readFileSync(file(), 'utf8'))).toEqual(both);
  });

  it('concurrent decides keep one record per rule and lose none', async () => {
    const out = await Promise.all([
      store.decide({ week: WEEK, ruleId: 'gem-rings', winners: ['kid-a'] }),
      store.decide({ week: WEEK, ruleId: 'gem-rings', winners: ['kid-b'] }),
      store.decide({ week: WEEK, ruleId: 'gem-race', winners: ['kid-c'] }),
    ]);
    expect(out.map((r) => r.winners)).toEqual([['kid-a'], ['kid-a'], ['kid-c']]);
    expect(Object.keys(await store.week(WEEK)).sort()).toEqual(['gem-race', 'gem-rings']);
  });

  it('one contest, one record a week: another rule id is answered with the first rule\'s record', async () => {
    const first = await store.decide({ week: WEEK, ruleId: 'gem-rings', contest: 'ring-contest', winners: ['kid-a'] });
    expect(first).toEqual({ ruleId: 'gem-rings', winners: ['kid-a'], at: AT, contest: 'ring-contest' });
    expect(await store.decide({ week: WEEK, ruleId: 'gem-rings-v2', contest: 'ring-contest', winners: ['kid-b'] })).toEqual(first);
    expect(Object.keys(await store.week(WEEK))).toEqual(['gem-rings']);
    // Another contest, no named contest, or another week is not that contest.
    expect((await store.decide({ week: WEEK, ruleId: 'gem-race', contest: 'activity-contest:race', winners: ['kid-b'] })).ruleId).toBe('gem-race');
    expect((await store.decide({ week: WEEK, ruleId: 'silver-rings', winners: ['kid-b'] })).ruleId).toBe('silver-rings');
    expect((await store.decide({ week: '2027-01-11', ruleId: 'gem-rings-v2', contest: 'ring-contest', winners: ['kid-b'] })).ruleId).toBe('gem-rings-v2');
  });

  it('a corrupt file is logged once per reason, again if it breaks after a good read', async () => {
    const error = vi.fn();
    store = new YamlContestResultsStore({ configService: { getHouseholdPath: (rel) => path.join(root, rel) }, logger: { ...quiet, error } });
    const read = () => store.week(WEEK).catch(() => {});
    put('gem-rings: [unclosed'); await read(); await read();
    expect(error).toHaveBeenCalledTimes(1);
    put('- kid-a'); await read(); await read();
    expect(error).toHaveBeenCalledTimes(2);
    put('{}\n'); await read();
    put('- kid-a'); await read();
    expect(error).toHaveBeenCalledTimes(3);
  });

  it('a rule named like an object method is still absent until decided', async () => {
    expect((await store.decide({ week: WEEK, ruleId: 'constructor', winners: ['kid-a'] })).winners).toEqual(['kid-a']);
  });

  it.each([['no', []], ['missing', undefined], ['blank', ['']]])('refuses %s winners', async (_label, winners) => {
    await expect(store.decide({ week: WEEK, ruleId: 'gem-rings', winners })).rejects.toThrow(/winners/);
    expect(fs.existsSync(file())).toBe(false);
  });

  it('refuses a week that is not a Monday', async () => {
    await expect(store.week('2027-01-05')).rejects.toThrow(/Monday/);
    await expect(store.decide({ week: '../x', ruleId: 'gem-rings', winners: ['kid-a'] })).rejects.toThrow(/Monday/);
  });

  it.each([
    ['bad YAML', 'gem-rings: [unclosed'], ['an empty file', ''], ['a list', '- kid-a'], ['an entry without winners', 'gem-rings: {at: x}'],
  ])('a corrupt file (%s) throws on read and on decide, and is left as it was', async (_label, text) => {
    put(text);
    await expect(store.week(WEEK)).rejects.toThrow(/contest results/);
    await expect(store.decide({ week: WEEK, ruleId: 'gem-race', winners: ['kid-a'] })).rejects.toThrow(/contest results/);
    expect(fs.readFileSync(file(), 'utf8')).toBe(text);
    // The queue goes on after a failure.
    expect((await store.decide({ week: '2027-01-11', ruleId: 'gem-race', winners: ['kid-a'] })).winners).toEqual(['kid-a']);
  });

  it('a file that exists but cannot be read throws', async () => {
    fs.mkdirSync(file(), { recursive: true });
    await expect(store.week(WEEK)).rejects.toThrow(/contest results/);
  });
});
