import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createMigrationOwnership } from './MigrationOwnership.mjs';

const HOUSEHOLD = 'home';
const SERIES = 'series-a';
const aliases = ['menu', 'menus'].map((kind) => ({
  kind, id: 'list-a', owner: 'agenda', canonicalContentId: `agenda:${SERIES}`, adminUrl: `/admin/content/agendas/${SERIES}`,
}));

let dir;
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

/** A manifest and its review file, as the migration store writes them. */
function writeMigration(phase) {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-ownership-'));
  const review = { householdId: HOUSEHOLD, seriesId: SERIES, documents: { plan: { plan_id: 'plan-a' } }, aliases };
  const digest = createHash('sha256').update(JSON.stringify(review)).digest('hex');
  const manifestPath = path.join(dir, `${SERIES}.json`);
  mkdirSync(path.join(`${manifestPath}.transactions`, digest), { recursive: true });
  writeFileSync(path.join(`${manifestPath}.transactions`, digest, 'review.json'), JSON.stringify({ ...review, digest }));
  writeFileSync(manifestPath, JSON.stringify({
    schema: 'agenda-migration-ownership/v1', householdId: HOUSEHOLD, seriesId: SERIES, planId: 'plan-a', digest, aliases, phase,
  }));
  return manifestPath;
}

describe('migration ownership', () => {
  it('a complete migration is read once and never re-validated', () => {
    const manifestPath = writeMigration('complete');
    const info = [];
    const ownership = createMigrationOwnership({ manifestPath, aliases, householdId: HOUSEHOLD, logger: { info: (...args) => info.push(args) } });
    rmSync(dir, { recursive: true, force: true });
    for (let i = 0; i < 10; i += 1) {
      expect(() => ownership.assertAgendaWritable({ seriesId: SERIES })).not.toThrow();
      expect(() => ownership.assertSharedWritable()).not.toThrow();
      expect(() => ownership.assertLegacyWritable({ kind: 'menu', id: 'list-b' })).not.toThrow();
      expect(() => ownership.assertLegacyWritable({ kind: 'menu', id: 'list-a' })).toThrow(expect.objectContaining({ code: 'resource_moved' }));
    }
    expect(ownership.read().phase).toBe('complete');
    expect(ownership.settledAtBoot).toBe(true);
    expect(info).toEqual([['agenda.ownership.retired', { seriesId: SERIES, phase: 'complete' }]]);
  });

  it('a retired migration is inert too', () => {
    const manifestPath = writeMigration('retired');
    const ownership = createMigrationOwnership({ manifestPath, aliases, householdId: HOUSEHOLD });
    rmSync(dir, { recursive: true, force: true });
    expect(() => ownership.assertAgendaWritable({ seriesId: SERIES })).not.toThrow();
  });

  it('a finished migration keeps its menu alias for the life of the process, without reading a file', () => {
    const manifestPath = writeMigration('complete');
    const ownership = createMigrationOwnership({ manifestPath, aliases, householdId: HOUSEHOLD });
    rmSync(dir, { recursive: true, force: true });
    expect(ownership.aliases.resolve({ kind: 'menus', id: 'list-a' })?.canonicalContentId).toBe(`agenda:${SERIES}`);
  });

  it('an in-progress migration still guards writes', () => {
    const manifestPath = writeMigration('installed');
    const ownership = createMigrationOwnership({ manifestPath, aliases, householdId: HOUSEHOLD });
    expect(() => ownership.assertAgendaWritable({ seriesId: SERIES })).toThrow(expect.objectContaining({ code: 'resource_moved' }));
    expect(ownership.settledAtBoot).toBe(false);
  });

  it('an unreadable manifest at boot keeps today\'s guarded behaviour instead of failing the boot', () => {
    dir = mkdtempSync(path.join(tmpdir(), 'agenda-ownership-'));
    const ownership = createMigrationOwnership({ manifestPath: path.join(dir, 'missing.json'), aliases, householdId: HOUSEHOLD });
    expect(() => ownership.assertAgendaWritable({ seriesId: SERIES })).toThrow();
    expect(ownership.settledAtBoot).toBe(false);
  });
});
