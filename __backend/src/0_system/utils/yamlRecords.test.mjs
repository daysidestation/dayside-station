import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { openYamlRecords } from './yamlRecords.mjs';

let dir, base;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yaml-records-')); base = path.join(dir, 'log'); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
const open = content => { fs.writeFileSync(`${base}.yml`, content); return openYamlRecords(base); };
const whole = records => yaml.load(records.pieces().join(''));

describe('openYamlRecords', () => {
  it('reads every record as the whole document reads', async () => {
    const shared = { a: [1, 2] };
    const data = { 'x:1:2020-01-01T00:00:00.000Z': { shared, again: shared, text: 'one\n\n  two\n', 'odd: key': 'é\u2028' }, 7: null, true: [], '2020-01-01': { list: ['- a', '# b'] } };
    const records = await open(yaml.dump(data, { lineWidth: -1 }));
    expect(Object.fromEntries(records.keys().map(key => [key, records.get(key)]))).toEqual(data);
    expect(whole(records)).toEqual(data);
  });

  it.each([
    ['an alias to another record', 'a: &x\n  n: 1\nb: *x\n', { a: { n: 1 }, b: { n: 1 } }],
    ['comments', '# top\na: 1\n# between\nb: 2\n', { a: 1, b: 2 }],
    ['a flow mapping', '{a: 1, b: {n: 2}}\n', { a: 1, b: { n: 2 } }],
    ['no last newline', 'a: 1\nb: |\n  two', { a: 1, b: 'two\n' }],
    ['no records', '{}\n', {}],
  ])('reads a file with %s', async (_, content, data) => {
    const records = await open(content);
    expect(whole(records)).toEqual(data);
    expect(whole(records.with({ set: { c: 3 }, remove: ['a'] }))).toEqual((({ a, ...rest }) => ({ ...rest, c: 3 }))(data));
  });

  it('refuses damage, a repeated record and a file that is not a mapping', async () => {
    for (const content of ['a: 1\nb: [ broken\nc: 3\n', 'a: 1\nb: 2\na: 3\n']) await expect(open(content)).rejects.toThrow();
    for (const content of ['- a\n', '']) await expect(open(content)).rejects.toMatchObject({ code: 'YAML_NOT_A_MAPPING' });
  });

  it('is the same object when a change changes nothing', async () => {
    const records = await open("a:   {n: 1}\nb: 'x'\n");
    expect(records.with({ set: { a: { n: 1 }, b: 'x' }, remove: ['missing'] })).toBe(records);
    const next = records.with({ set: { b: 'y' } });
    expect(next.pieces()).toEqual(['a:   {n: 1}\n', yaml.dump({ b: 'y' })]);
    expect(records.get('b')).toBe('x');
  });

  it('reads the file again after someone changed it, and a missing file as empty', async () => {
    expect((await openYamlRecords(base)).keys()).toEqual([]);
    const first = await open('a: 1\n');
    expect(await openYamlRecords(base)).toBe(first);
    expect((await open('a: 1\nbb: 2\n')).keys()).toEqual(['a', 'bb']);
  });
});
