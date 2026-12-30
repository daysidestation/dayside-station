import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { amendYamlText, openYamlText, replaceYamlText } from './yamlAmend.mjs';

const TEXT = `# What stands here.
tabs:
  - id: one
    displays: [a, b,   c]     # the first
  - { id: two, up: { from: "11-15", to: epiphany }, displays: [ a ] }

# The shelves
shelves:
  - id: a
    name: "A"   # its name
    mine: { keep: true }
    pins:
      - "films:1"   # One
      - "films:2"   # Two
      # after two
      - "films:3"
  - id: b
    name: B
`;
const amend = (change, comments) => { const next = parse(TEXT); change(next); return amendYamlText(TEXT, next, { comments }); };
const changed = (text) => { const was = TEXT.split('\n'); return text.split('\n').filter((line) => !was.includes(line)); };

describe('amendYamlText', () => {
  it('writes nothing new when nothing changed, to the byte', () => {
    expect(amend(() => {})).toBe(TEXT);
  });

  it('changes one line and leaves every other as it was written, comments and spacing too', () => {
    const text = amend((next) => { next.shelves[0].name = 'A shelf'; });
    expect(changed(text)).toEqual(['    name: "A shelf" # its name']);
    expect(text.split('\n')).toHaveLength(TEXT.split('\n').length);
  });

  it('a moved entry takes its comment with it, and one that comes back to a list keeps what was said of it', () => {
    const text = amend((next) => { next.shelves[0].pins = ['films:2', 'films:1', 'films:9']; next.shelves[1].leaveOut = ['films:3', 'films:1']; }, { 'films:9': 'Nine: the film' });
    expect(text).toMatch(/- "films:2" +# Two\n +- "films:1" +# One\n +- "films:9" +# Nine: the film\n/);
    expect(text).toMatch(/leaveOut:\n +- "?films:3"?\n +- "?films:1"? +# One/);
    expect(text).toContain('mine: { keep: true }');
  });

  it('entries are known by their id: reordered, one new, one gone', () => {
    const text = amend((next) => { next.shelves = [next.shelves[1], { id: 'new', name: 'New: one' }, next.shelves[0]]; next.tabs.pop(); });
    expect(parse(text).shelves.map(({ id }) => id)).toEqual(['b', 'new', 'a']);
    expect(text).toContain('# its name');
    expect(text).toContain('displays: [a, b,   c]     # the first');
  });

  it('a change that only the spaces tell apart is not taken for the old line', () => {
    const next = parse(TEXT);
    next.shelves[1].name = 'B B';
    const once = amendYamlText(TEXT, next);
    next.shelves[1].name = 'BB';
    expect(parse(amendYamlText(once, next)).shelves[1].name).toBe('BB');
  });

  it('an empty file and one of comments alone take the whole value', () => {
    expect(parse(amendYamlText('', { a: [1] }))).toEqual({ a: [1] });
    const text = amendYamlText('# mine\n', { a: 1 });
    expect([text.includes('# mine'), parse(text)]).toEqual([true, { a: 1 }]);
  });

  it('writes a value shared by two names apart when one changes, and refuses what it cannot read or write truly', () => {
    expect(() => amendYamlText('a: [', { a: 1 })).toThrow(/cannot be read/);
const apart = { a: { v: 2 }, b: { v: 1 } };
    expect(parse(amendYamlText('a: &x { v: 1 }\nb: *x\n', apart))).toEqual(apart);
    expect(() => amendYamlText('a: 1\n', { a: undefined })).toThrow(/not written/);
  });
});

describe('a file replaced under guard', () => {
  let root;
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'yaml-amend-')); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('is written only when it is still what was read', () => {
    const file = join(root, 'a');
    expect(openYamlText(file)).toEqual({ text: null, value: null });
    replaceYamlText(file, { expect: null, text: 'a: 1\n' });
    expect(openYamlText(file)).toEqual({ text: 'a: 1\n', value: { a: 1 } });
    writeFileSync(`${file}.yml`, 'a: 2\n');
    expect(() => replaceYamlText(file, { expect: 'a: 1\n', text: 'a: 3\n' })).toThrow(expect.objectContaining({ code: 'YAML_CHANGED' }));
    expect(readFileSync(`${file}.yml`, 'utf8')).toBe('a: 2\n');
    writeFileSync(`${file}.yml`, 'a: [\n');
    expect(() => openYamlText(file)).toThrow(expect.objectContaining({ code: 'YAML_MALFORMED' }));
  });

  it('keeps the texts before, the last fifty of its own', () => {
    const file = join(root, 'a.b');
    const versions = join(root, 'versions');
    let text = null;
    for (let i = 0; i <= 52; i += 1) { replaceYamlText(file, { expect: text, text: `a: ${i}\n`, versions }); text = `a: ${i}\n`; }
    replaceYamlText(file, { expect: text, text, versions });
    replaceYamlText(join(root, 'b'), { expect: null, text: 'b: 1\n', versions });
    const kept = readdirSync(versions).sort();
    expect([kept.length, kept[0], kept.at(-1)]).toEqual([50, 'a.b-0003.yml', 'a.b-0052.yml']);
    expect(readFileSync(join(versions, 'a.b-0052.yml'), 'utf8')).toBe('a: 51\n');
  });
});
