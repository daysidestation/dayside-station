// @vitest-environment node
// A relay's day file holds every record of that day, so an append rewrites all
// of them. A file that could not be used is kept aside, never dropped.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlDayLogDatastore } from './YamlDayLogDatastore.mjs';

const TS = '2030-01-06T10:00:00-08:00';
const logger = { warn() {} };

describe('YamlDayLogDatastore over a day file it cannot use', () => {
  let root; let dir; let file; let log;
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'day-log-'));
    dir = path.join(root, 'relay-a');
    file = path.join(dir, '2030-01-06.yml');
    mkdirSync(dir);
    log = new YamlDayLogDatastore({ root, timezone: 'America/Los_Angeles', logger });
  });
  afterEach(() => { try { chmodSync(file, 0o600); } catch { /* absent */ } rmSync(root, { recursive: true, force: true }); });

  const writers = {
    append: () => log.append('relay-a', { kind: 'new', ts: TS }),
    appendAt: () => log.appendAt('relay-a', Date.parse(TS), { kind: 'new', ts: TS }),
  };
  for (const [name, write] of Object.entries(writers)) {
    for (const [label, text] of [['malformed YAML', '- kind: [old\n'], ['a mapping', 'kind: old\n']]) {
      it(`${name} keeps the bytes of ${label} and stores the new record`, async () => {
        writeFileSync(file, text);
        await write();
        expect(yaml.load(readFileSync(file, 'utf8'))).toEqual([{ kind: 'new', ts: TS }]);
        const kept = readdirSync(dir).filter((entry) => entry.includes('.unreadable-'));
        expect(kept).toHaveLength(1);
        expect(readFileSync(path.join(dir, kept[0]), 'utf8')).toBe(text);
      });
    }

    it.skipIf(process.getuid?.() === 0)(`${name} fails when the day file cannot be opened`, async () => {
      writeFileSync(file, '- kind: old\n');
      chmodSync(file, 0o000);
      await expect(write()).rejects.toMatchObject({ code: 'EACCES' });
      chmodSync(file, 0o600);
      expect(readFileSync(file, 'utf8')).toBe('- kind: old\n');
    });
  }

  it('appends to a readable day', async () => {
    writeFileSync(file, '- kind: old\n');
    await writers.append();
    expect(yaml.load(readFileSync(file, 'utf8')).map((row) => row.kind)).toEqual(['old', 'new']);
    expect(await log.hasRowAt('relay-a', Date.parse(TS), (row) => row.kind === 'old')).toBe(true);
    expect(await log.hasRowAt('relay-a', Date.parse(TS), (row) => row.kind === 'other')).toBe(false);
  });
});
