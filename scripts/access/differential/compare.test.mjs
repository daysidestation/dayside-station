import { describe, expect, it } from 'vitest';
import { verdictReader } from './verdicts.mjs';
import { compare, exitCode, unusedKnown } from './compare.mjs';

const legacy = (id, verdict, status = 200, reason = null) => ({ id, status, verdict, reason });
const enforcing = (id, status) => ({ id, status });
const one = (verdict, status, { legacyStatus = 200, known = [] } = {}) => compare({
  legacy: [legacy('sample', verdict, legacyStatus)], enforcing: [enforcing('sample', status)], known });

describe('compare', () => {
  it('agrees when the judge refuses and enforcement answers 401 or 403', () => {
    expect(one('refuse', 403)).toEqual({ agree: 1, differences: [] });
    expect(one('refuse', 401)).toEqual({ agree: 1, differences: [] });
  });

  it('agrees when the judge allows and enforcement answers below 400', () => {
    expect(one('allow', 200)).toEqual({ agree: 1, differences: [] });
    expect(one('allow', 304)).toEqual({ agree: 1, differences: [] });
  });

  it('calls an allowed request that enforcement refuses judge_lenient', () => {
    const { agree, differences } = one('allow', 403);
    expect(agree).toBe(0);
    expect(differences).toEqual([{ id: 'sample', kind: 'judge_lenient', legacyStatus: 200, verdict: 'allow', reason: null,
      enforcingStatus: 403, known: false }]);
  });

  it('calls a refused request that enforcement allows judge_strict', () => {
    expect(one('refuse', 200).differences[0].kind).toBe('judge_strict');
  });

  it('calls a request the judge did not speak for unchecked, whatever enforcement answered', () => {
    for (const status of [200, 204, 401, 403, 404, 409]) expect(one('unchecked', status).differences[0].kind).toBe('unchecked');
  });

  it('calls any 5xx other, from either run and whatever the judge said', () => {
    for (const verdict of ['allow', 'refuse', 'unchecked']) expect(one(verdict, 503).differences[0].kind).toBe('other');
    expect(one('unchecked', 200, { legacyStatus: 500 }).differences[0].kind).toBe('other');
  });

  it('calls a 404 or 409 from enforcement other when the judge gave a verdict', () => {
    expect(one('allow', 404).differences[0].kind).toBe('other');
    expect(one('refuse', 409).differences[0].kind).toBe('other');
    expect(one('allow', 400).differences[0].kind).toBe('other');
  });

  it('keeps the reason the judge gave', () => {
    const { differences } = compare({ legacy: [legacy('sample', 'refuse', 200, 'not_permitted')], enforcing: [enforcing('sample', 200)], known: [] });
    expect(differences[0].reason).toBe('not_permitted');
  });

  it('marks a listed difference as known, and exits 0 only when all are', () => {
    const runs = { legacy: [legacy('first', 'allow'), legacy('second', 'refuse'), legacy('third', 'allow')],
      enforcing: [enforcing('first', 403), enforcing('second', 200), enforcing('third', 200)] };
    const listed = { id: 'first', kind: 'judge_lenient', reason: 'sample', ticket: 'sample1' };
    const some = compare({ ...runs, known: [listed] });
    expect(some.agree).toBe(1);
    expect(some.differences.map(row => [row.id, row.known])).toEqual([['first', true], ['second', false]]);
    expect(exitCode(some)).toBe(1);
    const all = compare({ ...runs, known: [listed, { id: 'second', kind: 'judge_strict', reason: 'sample' }] });
    expect(exitCode(all)).toBe(0);
    expect(exitCode({ agree: 3, differences: [] })).toBe(0);
  });

  it('does not accept a listing for another kind of difference', () => {
    const result = one('allow', 403, { known: [{ id: 'sample', kind: 'unchecked', reason: 'sample' }] });
    expect(result.differences[0].known).toBe(false);
  });

  it('does not accept a listing once enforcement answers something else than the entry names', () => {
    const known = [{ id: 'sample', kind: 'unchecked', reason: 'Refused today as well.', enforcing: 403 }];
    expect(one('unchecked', 403, { legacyStatus: 403, known }).differences[0].known).toBe(true);
    const opened = one('unchecked', 200, { legacyStatus: 403, known });
    expect(opened.differences[0]).toMatchObject({ kind: 'unchecked', known: false });
    expect(exitCode(opened)).toBe(1);
    expect(() => one('unchecked', 403, { known: [{ ...known[0], enforcing: 'refused' }] })).toThrow(/status/);
  });

  it('refuses a known list with no reason, a repeated id, or a lenient judge without a ticket', () => {
    const bad = known => () => one('allow', 403, { known });
    expect(bad([{ id: 'sample', kind: 'judge_lenient', ticket: 'sample1' }])).toThrow(/reason/);
    expect(bad([{ id: 'sample', kind: 'judge_lenient', reason: 'sample' }])).toThrow(/ticket/);
    expect(bad([{ id: 'sample', kind: 'other', reason: 'a' }, { id: 'sample', kind: 'other', reason: 'b' }])).toThrow(/twice/);
  });

  it('fails when a request is missing from one run', () => {
    expect(() => compare({ legacy: [legacy('first', 'allow')], enforcing: [], known: [] })).toThrow(/first.*enforcing/);
    expect(() => compare({ legacy: [], enforcing: [enforcing('second', 200)], known: [] })).toThrow(/second.*legacy/);
  });

  it('fails when a request was sent twice in one run', () => {
    expect(() => compare({ legacy: [legacy('first', 'allow'), legacy('first', 'allow')], enforcing: [enforcing('first', 200)], known: [] }))
      .toThrow(/twice/);
  });

  it('lists known entries that no longer differ', () => {
    const result = one('allow', 200, { known: [{ id: 'sample', kind: 'other', reason: 'sample' }, { id: 'gone', kind: 'other', reason: 'sample' }] });
    expect(unusedKnown(result, [{ id: 'sample' }, { id: 'gone' }])).toEqual(['sample', 'gone']);
  });
});

it('reads a concurrent append only once its newline arrives and rejects malformed records', () => {
  let text = '{"effect":"allow"}\n{"effect":"ref';
  const read = verdictReader(() => text);
  expect(read()).toEqual([{ effect: 'allow' }]);
  text += 'use"}';
  expect(read()).toEqual([]);
  text += '\n';
  expect(read()).toEqual([{ effect: 'refuse' }]);
  expect(read()).toEqual([]);
  text += '{broken}\n';
  expect(read).toThrow(SyntaxError);
});
