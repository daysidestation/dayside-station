import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, describe, expect, it } from 'vitest';
import { YamlReviewStore } from './YamlReviewStore.mjs';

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
    new YamlReviewStore({ basePath: base, ownerKey: 'member' }).create(doc('aaa111'));
    expect(fs.readdirSync(dirOf(base, 'member'))).toEqual(['aaa111.yml']);
  });

  it('lists and reads only the owner it was built for', () => {
    const base = tmpBase();
    const mine = new YamlReviewStore({ basePath: base, ownerKey: 'member' });
    const theirs = new YamlReviewStore({ basePath: base, ownerKey: 'other' });
    mine.create(doc('aaa111'));
    theirs.create(doc('bbb222', { ownerKey: 'other' }));
    expect(mine.list().map((d) => d.id)).toEqual(['aaa111']);
    expect(mine.read('aaa111').question).toBe('When did the garden do well?');
    expect(codeOf(() => mine.read('bbb222'))).toBe('not_found');
    expect(codeOf(() => mine.read('zzz999'))).toBe('not_found');
  });

  it('lists nothing when the owner has no review directory', () => {
    expect(new YamlReviewStore({ basePath: tmpBase(), ownerKey: 'member' }).list()).toEqual([]);
  });

  it.each(['', '..', '../other', 'a/b', '.hidden', null, undefined])('refuses the owner key %s', (ownerKey) => {
    expect(codeOf(() => new YamlReviewStore({ basePath: tmpBase(), ownerKey }))).toBe('invalid_segment');
  });

  it.each(['', '..', '../../other/life/reviews/bbb222', 'a/b', '.hidden', null, 7])('refuses the id %s', (id) => {
    const store = new YamlReviewStore({ basePath: tmpBase(), ownerKey: 'member' });
    expect(codeOf(() => store.read(id))).toBe('invalid_segment');
    expect(codeOf(() => store.update(id, 1, () => {}))).toBe('invalid_segment');
    expect(codeOf(() => store.create(doc(id)))).toBe('invalid_segment');
  });

  it('refuses to create over an existing review', () => {
    const store = new YamlReviewStore({ basePath: tmpBase(), ownerKey: 'member' });
    store.create(doc('aaa111'));
    expect(codeOf(() => store.create(doc('aaa111', { question: 'Another' })))).toBe('exists');
    expect(store.read('aaa111').question).toBe('When did the garden do well?');
  });

  it('writes revision + 1 on a save that carries the stored revision', () => {
    const store = new YamlReviewStore({ basePath: tmpBase(), ownerKey: 'member' });
    store.create(doc('aaa111'));
    const saved = store.update('aaa111', 1, (d) => { d.cursor = 2; });
    expect(saved.revision).toBe(2);
    expect(store.read('aaa111')).toMatchObject({ revision: 2, cursor: 2 });
  });

  it('refuses the second of two saves that loaded the same revision', () => {
    const store = new YamlReviewStore({ basePath: tmpBase(), ownerKey: 'member' });
    store.create(doc('aaa111'));
    store.update('aaa111', 1, (d) => { d.cursor = 2; });
    expect(codeOf(() => store.update('aaa111', 1, (d) => { d.cursor = 3; }))).toBe('stale_revision');
    expect(codeOf(() => store.update('aaa111', undefined, () => {}))).toBe('stale_revision');
    expect(store.read('aaa111').cursor).toBe(2);
  });

  it('reads, compares and writes without yielding', () => {
    const store = new YamlReviewStore({ basePath: tmpBase(), ownerKey: 'member' });
    store.create(doc('aaa111'));
    const result = store.update('aaa111', 1, (d) => { d.cursor = 2; });
    expect(result).not.toBeInstanceOf(Promise);
  });

  it('keeps keys it does not know through a save', () => {
    const base = tmpBase();
    fs.mkdirSync(dirOf(base, 'member'), { recursive: true });
    fs.writeFileSync(path.join(dirOf(base, 'member'), 'aaa111.yml'), [
      'id: aaa111', 'ownerKey: member', 'revision: 4', 'status: draft', 'cursor: 2',
      "question: 'When did the garden do well?'",
      'x_future:', '  nested: [1, 2]',
      'materials:',
      '  - ref: { context: lifelog, source: calendar, date: "2025-08-10" }',
      '    label: Garden club', '    kept: unset', '    x_note: stays',
      '',
    ].join('\n'));
    const store = new YamlReviewStore({ basePath: base, ownerKey: 'member' });
    store.update('aaa111', 4, (d) => { d.cursor = 3; d.materials[0].kept = 'yes'; });
    const after = store.read('aaa111');
    expect(after.x_future).toEqual({ nested: [1, 2] });
    expect(after.materials[0]).toMatchObject({ kept: 'yes', x_note: 'stays' });
    expect(after.revision).toBe(5);
  });

  it('leaves the file as it was when the change is refused', () => {
    const base = tmpBase();
    const store = new YamlReviewStore({ basePath: base, ownerKey: 'member' });
    store.create(doc('aaa111'));
    const file = path.join(dirOf(base, 'member'), 'aaa111.yml');
    const before = fs.readFileSync(file, 'utf8');
    expect(() => store.update('aaa111', 1, () => { throw new Error('refused'); })).toThrow('refused');
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
    expect(fs.readdirSync(dirOf(base, 'member'))).toEqual(['aaa111.yml']);
  });

  it('skips a file that is not a review mapping, and one whose id is not its name', () => {
    const base = tmpBase();
    const store = new YamlReviewStore({ basePath: base, ownerKey: 'member' });
    store.create(doc('aaa111'));
    fs.writeFileSync(path.join(dirOf(base, 'member'), 'bbb222.yml'), '- just\n- a list\n');
    fs.writeFileSync(path.join(dirOf(base, 'member'), 'ccc333.yml'), 'id: aaa111\nrevision: 1\n');
    expect(store.list().map((d) => d.id)).toEqual(['aaa111']);
    expect(codeOf(() => store.read('bbb222'))).toBe('not_found');
    expect(codeOf(() => store.read('ccc333'))).toBe('not_found');
  });

  it('has no delete and no method that takes an owner', () => {
    const methods = Object.getOwnPropertyNames(YamlReviewStore.prototype).sort();
    expect(methods).toEqual(['constructor', 'create', 'list', 'read', 'update']);
  });
});
