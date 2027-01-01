import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';

let root, data;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(tmpdir(), 'data-values-'));
  data = new DataService({ configService: {
    getDataDir: () => root, getHeadOfHousehold: () => 'person', getHouseholdPath: (p) => path.join(root, 'household', p),
  } });
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });

describe.each(['user', 'household', 'system', 'content'])('SD05.4: %s values', (scope) => {
  it.each([[false], [0], ['']])('an ordinary read keeps a stored %j', (value) => {
    expect(data[scope].write('flags/one', value)).toBe(true);
    expect(data[scope].read('flags/one')).toBe(value);
  });
  it('an ordinary read of a missing file is null', () => {
    expect(data[scope].read('flags/none')).toBeNull();
  });
});

describe.each(['user', 'household', 'system'])('SD05.4: %s strict reads and atomic writes', (scope) => {
  it('a stored null differs from a missing file', () => {
    data[scope].write('flags/empty', null);
    expect(data[scope].readStrictEntry('flags/empty')).toEqual({ found: true, value: null });
    expect(data[scope].readStrictEntry('flags/none')).toEqual({ found: false, value: null });
    data[scope].write('flags/off', false);
    expect(data[scope].readStrict('flags/off')).toBe(false);
  });

  it('strict reads reject dangling links but still accept a readable target and an absent entry', () => {
    for (const name of ['flags/linked', 'flags/linked.snapshot']) {
      const file = data[scope].resolvePath(name);
      const target = file + '.source';
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.symlinkSync(target, file);
      expect(data[scope].read(name)).toBeNull();
      expect(() => data[scope].readStrictEntry(name)).toThrow(expect.objectContaining({ code: 'YAML_DANGLING_LINK' }));
      expect(() => data[scope].readStrict(name)).toThrow(expect.objectContaining({ code: 'YAML_DANGLING_LINK' }));
      fs.writeFileSync(target, 'count: 3');
      expect(data[scope].readStrictEntry(name)).toEqual({ found: true, value: { count: 3 } });
      fs.unlinkSync(file);
      expect(data[scope].readStrictEntry(name)).toEqual({ found: false, value: null });
    }
  });

  it('an unchanged file is parsed once, a caller may edit its copy, and any later write is seen', () => {
    data[scope].writeAtomic('flags/kept', { rows: [1] });
    const file = data[scope].resolvePath('flags/kept');
    const read = vi.spyOn(fs, 'readFileSync');
    const first = data[scope].readStrict('flags/kept');
    first.rows.push(2);
    expect(data[scope].readStrict('flags/kept')).toEqual({ rows: [1] });
    expect(read.mock.calls.filter(([path]) => path === file)).toHaveLength(1);
    // By another process, in place.
    fs.writeFileSync(file, 'rows: [1, 2, 3]\n');
    expect(data[scope].readStrict('flags/kept')).toEqual({ rows: [1, 2, 3] });
    fs.rmSync(file);
    expect(data[scope].readStrictEntry('flags/kept')).toEqual({ found: false, value: null });
  });

  it('a replaced file whose folder could not be flushed counts as written, and can be told apart', () => {
    expect(data[scope].writeAtomicResult('flags/two', { n: 1 })).toBe('saved');
    const open = fs.openSync;
    vi.spyOn(fs, 'openSync').mockImplementation((file, ...rest) => {
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) throw Object.assign(new Error('flush failed'), { code: 'EIO' });
      return open(file, ...rest);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(data[scope].writeAtomicResult('flags/two', { n: 2 })).toBe('saved-unflushed');
    expect(data[scope].writeAtomic('flags/two', { n: 3 })).toBe(true);
    expect(data[scope].read('flags/two')).toEqual({ n: 3 });
    expect(warn).toHaveBeenCalled();
  });

  it('a write that never replaced the file is a failure and leaves the old document', () => {
    data[scope].writeAtomic('flags/three', { n: 1 });
    expect(data[scope].writeAtomicResult('flags/three', { bad: 1n })).toBe('failed');
    expect(data[scope].writeAtomic('flags/three', { bad: 1n })).toBe(false);
    expect(data[scope].read('flags/three')).toEqual({ n: 1 });
  });
});
