/**
 * The archives that are the only copy of household data are kept for good:
 * the pre-migration originals (2026-12-14-retire-series-migration) and the
 * game rules' presentation lists a later step stripped (2026-12-15-strip-
 * presentation-lists-from-game-rules). Their ledger entries were written
 * before steps declared `retain`; the first pass of this build names it in
 * them, so the archives outlive the steps' code.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlAgendaHousekeeping } from '../YamlAgendaHousekeeping.mjs';
import { housekeepingSteps } from './index.mjs';
import { ARCHIVE_RETENTION_DAYS } from '../../../domain/agendaPolicy.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
const KEPT = ['2026-12-14-retire-series-migration', '2026-12-15-strip-presentation-lists-from-game-rules'];
const EXPIRES = '2026-12-14-remove-dead-request-receipts';

let home;
let root;
let at;
const runner = (steps) => new YamlAgendaHousekeeping({
  pathForHousehold: () => home, steps, clock: () => at, logger: { info() {}, warn() {}, error() {} },
});
const ledger = () => yaml.load(readFileSync(path.join(root, '_housekeeping.yml'), 'utf8'));

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'agenda-retained-'));
  root = path.join(home, 'agendas');
  // Every step recorded, as on the live ledger, none of them with `retain`.
  const steps = Object.fromEntries(housekeepingSteps.map((step) => [step.id, { at: '2026-12-16T00:00:00.000Z', outcome: 'done', counts: {} }]));
  mkdirSync(root, { recursive: true });
  writeFileSync(path.join(root, '_housekeeping.yml'), yaml.dump({ schema: 'agenda-housekeeping/v1', steps, expired: {} }));
  for (const id of [...KEPT, EXPIRES]) {
    mkdirSync(path.join(root, '_archive', id), { recursive: true });
    writeFileSync(path.join(root, '_archive', id, 'original.yml'), 'a: 1\n');
  }
  at = new Date('2026-12-20T00:00:00Z');
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('archives that are the only copy of household data', () => {
  it('are kept indefinitely: the first pass names it in their ledger entries, which hold once the code is gone', async () => {
    for (const id of KEPT) expect(housekeepingSteps.find((step) => step.id === id)?.retain, id).toBe('forever');
    await runner(housekeepingSteps).pass({ householdId: 'h' });
    for (const id of KEPT) expect(ledger().steps[id].retain, id).toBe('forever');
    expect(ledger().steps[EXPIRES].retain).toBeUndefined();
    at = new Date(at.getTime() + (ARCHIVE_RETENTION_DAYS + 2) * DAY_MS);
    const { expired } = await runner([]).pass({ householdId: 'h' });
    expect(expired).toEqual([EXPIRES]);
    for (const id of KEPT) expect(existsSync(path.join(root, '_archive', id)), id).toBe(true);
  });
});
