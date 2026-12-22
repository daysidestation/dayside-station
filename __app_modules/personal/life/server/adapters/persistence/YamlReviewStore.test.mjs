import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { YamlReviewStore } from './YamlReviewStore.mjs';

// Review ids are 32 lowercase hex characters. These are plainly made up.
const A = 'a'.repeat(32);
const B = 'b'.repeat(32);
const C = 'c'.repeat(32);
const ABSENT = 'f'.repeat(32);

const created = [];
afterAll(() => { for (const dir of created) fs.rmSync(dir, { recursive: true, force: true }); });

function tmpBase() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'life-review-store-'));
  created.push(base);
  return base;
}
const doc = (id, over = {}) => ({
  id, ownerKey: 'member', revision: 1, question: 'When did the garden do well?', status: 'draft',
  period: { start: '2025-06-01', end: '2026-06-01', zone: 'UTC' }, createdAt: '2026-06-01T18:00:00.000Z',
  cursor: 1, coverage: [], loads: [], materials: [], responses: [], decisions: [], ...over,
});
const codeOf = (fn) => { try { fn(); } catch (error) { return error.code ?? `unexpected: ${error.message}`; } return 'no error'; };
const dirOf = (base, owner) => path.join(base, owner, 'life', 'reviews');

describe('YamlReviewStore', () => {
  it('writes one file per review under the owner directory', () => {
    const base = tmpBase();
    new YamlReviewStore({ basePath: base, ownerKey: 'member' }).create(doc(A));
    expect(fs.readdirSync(dirOf(base, 'member'))).toEqual([`${A}.yml`]);
  });

  it('lists and reads only the owner it was built for', () => {
    const base = tmpBase();
    const mine = new YamlReviewStore({ basePath: base, ownerKey: 'member' });
    const theirs = new YamlReviewStore({ basePath: base, ownerKey: 'other' });
    mine.create(doc(A));
    theirs.create(doc(B, { ownerKey: 'other' }));
    expect(mine.list().map((d) => d.id)).toEqual([A]);
    expect(mine.read(A).question).toBe('When did the garden do well?');
    expect(codeOf(() => mine.read(B))).toBe('not_found');
    expect(codeOf(() => mine.read(ABSENT))).toBe('not_found');
  });

  it('lists nothing when the owner has no review directory', () => {
    expect(new YamlReviewStore({ basePath: tmpBase(), ownerKey: 'member' }).list()).toEqual([]);
  });

  it.each(['', '..', '../other', 'a/b', '.hidden', null, undefined])('refuses the owner key %s', (ownerKey) => {
    expect(codeOf(() => new YamlReviewStore({ basePath: tmpBase(), ownerKey }))).toBe('invalid_segment');
  });

  it.each(['', '..', `../../other/life/reviews/${B}`, 'a/b', '.hidden', null, 7, 'aaa111', 'A'.repeat(32), 'a'.repeat(31), 'a'.repeat(33), `${'a'.repeat(31)}g`, `${A}\n`])('refuses the id %s', (id) => {
    const store = new YamlReviewStore({ basePath: tmpBase(), ownerKey: 'member' });
    expect(codeOf(() => store.read(id))).toBe('invalid_segment');
    expect(codeOf(() => store.update(id, 1, () => {}))).toBe('invalid_segment');
    expect(codeOf(() => store.create(doc(id)))).toBe('invalid_segment');
  });

  it('refuses to create over an existing review', () => {
    const store = new YamlReviewStore({ basePath: tmpBase(), ownerKey: 'member' });
    store.create(doc(A));
    expect(codeOf(() => store.create(doc(A, { question: 'Another' })))).toBe('exists');
    expect(store.read(A).question).toBe('When did the garden do well?');
  });

  it('writes revision + 1 on a save that carries the stored revision', () => {
    const store = new YamlReviewStore({ basePath: tmpBase(), ownerKey: 'member' });
    store.create(doc(A));
    const saved = store.update(A, 1, (d) => { d.cursor = 2; });
    expect(saved.revision).toBe(2);
    expect(store.read(A)).toMatchObject({ revision: 2, cursor: 2 });
  });

  it('refuses the second of two saves that loaded the same revision', () => {
    const store = new YamlReviewStore({ basePath: tmpBase(), ownerKey: 'member' });
    store.create(doc(A));
    store.update(A, 1, (d) => { d.cursor = 2; });
    expect(codeOf(() => store.update(A, 1, (d) => { d.cursor = 3; }))).toBe('stale_revision');
    expect(codeOf(() => store.update(A, undefined, () => {}))).toBe('stale_revision');
    expect(store.read(A).cursor).toBe(2);
  });

  it('reads, compares and writes without yielding', () => {
    const store = new YamlReviewStore({ basePath: tmpBase(), ownerKey: 'member' });
    store.create(doc(A));
    const result = store.update(A, 1, (d) => { d.cursor = 2; });
    expect(result).not.toBeInstanceOf(Promise);
  });

  it('keeps keys it does not know through a save', () => {
    const base = tmpBase();
    fs.mkdirSync(dirOf(base, 'member'), { recursive: true });
    fs.writeFileSync(path.join(dirOf(base, 'member'), `${A}.yml`), [
      `id: ${A}`, 'ownerKey: member', 'revision: 4', 'status: draft', 'cursor: 2',
      "question: 'When did the garden do well?'",
      'x_future:', '  nested: [1, 2]',
      'materials:',
      '  - ref: { context: lifelog, source: calendar, date: "2025-08-10" }',
      '    label: Garden club', '    kept: unset', '    x_note: stays',
      '',
    ].join('\n'));
    const store = new YamlReviewStore({ basePath: base, ownerKey: 'member' });
    store.update(A, 4, (d) => { d.cursor = 3; d.materials[0].kept = 'yes'; });
    const after = store.read(A);
    expect(after.x_future).toEqual({ nested: [1, 2] });
    expect(after.materials[0]).toMatchObject({ kept: 'yes', x_note: 'stays' });
    expect(after.revision).toBe(5);
  });

  it('leaves the file as it was when the change is refused', () => {
    const base = tmpBase();
    const store = new YamlReviewStore({ basePath: base, ownerKey: 'member' });
    store.create(doc(A));
    const file = path.join(dirOf(base, 'member'), `${A}.yml`);
    const before = fs.readFileSync(file, 'utf8');
    expect(() => store.update(A, 1, () => { throw new Error('refused'); })).toThrow('refused');
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
    expect(fs.readdirSync(dirOf(base, 'member'))).toEqual([`${A}.yml`]);
  });

  it('skips a file that is not a review mapping, and one whose id is not its name', () => {
    const base = tmpBase();
    const store = new YamlReviewStore({ basePath: base, ownerKey: 'member' });
    store.create(doc(A));
    fs.writeFileSync(path.join(dirOf(base, 'member'), `${B}.yml`), '- just\n- a list\n');
    fs.writeFileSync(path.join(dirOf(base, 'member'), `${C}.yml`), `id: ${A}\nrevision: 1\n`);
    expect(store.list().map((d) => d.id)).toEqual([A]);
    expect(codeOf(() => store.read(B))).toBe('not_found');
    expect(codeOf(() => store.read(C))).toBe('not_found');
  });

  it('lists the readable reviews when one file cannot be parsed, and still fails to read that one', () => {
    const base = tmpBase();
    const store = new YamlReviewStore({ basePath: base, ownerKey: 'member' });
    store.create(doc(A));
    fs.writeFileSync(path.join(dirOf(base, 'member'), `${B}.yml`), 'id: [unclosed\n  question: "half a file\n');
    expect(store.list().map((d) => d.id)).toEqual([A]);
    expect(() => store.read(B)).toThrow();
  });

  it('reports how many files a listing skipped as a count, with no file name', () => {
    const base = tmpBase();
    const logger = { warn: vi.fn() };
    const store = new YamlReviewStore({ basePath: base, ownerKey: 'member', logger });
    store.create(doc(A));
    expect(store.list()).toHaveLength(1);
    expect(logger.warn).not.toHaveBeenCalled();
    fs.writeFileSync(path.join(dirOf(base, 'member'), `${B}.yml`), 'id: [unclosed\n');
    fs.writeFileSync(path.join(dirOf(base, 'member'), `${C}.yml`), '- just\n- a list\n');
    fs.writeFileSync(path.join(dirOf(base, 'member'), 'notes-to-self.yml'), 'id: notes-to-self\n');
    expect(store.list().map((d) => d.id)).toEqual([A]);
    expect(logger.warn.mock.calls).toEqual([['life.review.files-skipped', { count: 3 }]]);
  });

  it('has no delete and no method that takes an owner', () => {
    const methods = Object.getOwnPropertyNames(YamlReviewStore.prototype).sort();
    expect(methods).toEqual(['constructor', 'create', 'list', 'read', 'update']);
  });
});
