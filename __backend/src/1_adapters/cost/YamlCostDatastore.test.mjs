import os from 'os';
import path from 'path';
import sync, { promises as fs } from 'fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import yaml from 'yaml';
import { CostEntry } from '#domains/cost/entities/CostEntry.mjs';
import { CostCategory } from '#domains/cost/value-objects/CostCategory.mjs';
import { Money } from '#domains/cost/value-objects/Money.mjs';
import { Attribution } from '#domains/cost/value-objects/Attribution.mjs';
import { CostIngestionService } from '#apps/cost/services/CostIngestionService.mjs';
import { YamlCostDatastore } from './YamlCostDatastore.mjs';

const occurredAt = new Date('2026-08-01T00:30:00Z');
const cost = (id, amount = 3, metadata = {}) => new CostEntry({
  id, occurredAt, amount: new Money(amount), metadata, entryType: 'usage',
  category: CostCategory.fromString('sample/service'), attribution: new Attribution({ householdId: 'sample' }),
});
const read = async file => yaml.parse(await fs.readFile(file, 'utf8'));
let dataRoot, file, store;

beforeEach(async () => {
  dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cost-store-'));
  file = path.join(dataRoot, '2026-08', 'entries.yml');
  store = new YamlCostDatastore({ dataRoot });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dataRoot, { recursive: true, force: true });
});

describe('YamlCostDatastore default FileIO', () => {
  it('returns no entries for a month that has not been recorded', async () => {
    await expect(store.findByPeriod(new Date('2026-08-01T00:00:00Z'), new Date('2026-08-31T23:59:59Z')))
      .resolves.toEqual([]);
  });

  it('writes a month-partitioned YAML entry through its default IO', async () => {
    const serialized = { id: 'cost-1', occurredAt: '2026-08-15T12:00:00Z', amount: 5 };

    await store.save({ id: 'cost-1', occurredAt: new Date(serialized.occurredAt), toJSON: () => serialized });

    expect(yaml.parse(await fs.readFile(file, 'utf8'))).toEqual({ entries: [serialized] });
  });

  it('keeps monthly history and extensions when a charge is corrected and replayed', async () => {
    await store.saveBatch([cost('a', 1, { note: 'retained' }), cost('b')]);
    const original = await read(file);
    original.revision = 1;
    original.entries[0].extra = { recorded: true };
    original.entries[0].amount.source = 'manual';
    original.entries[0].attribution.source = 'manual';
    original.entries[0].attribution.userId = 'previous';
    await fs.writeFile(file, yaml.stringify(original));
    await fs.chmod(file, 0o600);
    await store.save(cost('a', 2, { corrected: true }));
    await store.saveBatch([cost('a', 2), cost('c')]);
    const saved = await read(file);
    expect(saved.revision).toBe(1);
    expect(saved.entries.map(row => row.id)).toEqual(['a', 'b', 'c']);
    expect(saved.entries[1]).toEqual(original.entries[1]);
    expect(saved.entries[0]).toMatchObject({
      amount: { amount: 2, source: 'manual' }, attribution: { source: 'manual' },
      metadata: { note: 'retained', corrected: true }, extra: { recorded: true },
    });
    expect(saved.entries[0].attribution).not.toHaveProperty('userId');
    expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
  });

  it('records overlapping cost events and reconciliation in the same UTC month', async () => {
    const source = { getSourceId: () => 'sample', onCost() {}, fetchCosts: async () => [cost('c')] };
    const ingestion = new CostIngestionService({ costRepository: store, sources: [source], logger: {} });
    const other = new YamlCostDatastore({ dataRoot });
    await Promise.all([ingestion.handleCostEvent(cost('a')), other.saveBatch([cost('b')]), ingestion.reconcile()]);
    const found = await store.findByPeriod(occurredAt, occurredAt);
    expect(found.map(entry => entry.id).sort()).toEqual(['a', 'b', 'c']);
  });

  it('refuses damaged or ambiguous monthly histories without replacing their bytes', async () => {
    await store.save(cost('first'));
    const valid = await fs.readFile(file);
    for (const bytes of ['', 'null', '[]', '{}', 'private: [broken', 'entries: false', 'entries: {}',
      'entries: [null]', 'entries: [{}]', 'entries: [{id: duplicate}, {id: duplicate}]']) {
      await fs.writeFile(file, bytes);
      await expect(store.save(cost('second'))).rejects.toThrow(/cost/i);
      await expect(store.saveBatch([cost('third')])).rejects.toThrow(/cost/i);
      expect(await fs.readFile(file, 'utf8')).toBe(bytes);
    }
    await fs.writeFile(file, valid);
    const alternate = file.replace(/\.yml$/, '.yaml');
    await fs.writeFile(alternate, valid);
    await expect(store.save(cost('second'))).rejects.toThrow();
    expect(await fs.readFile(file)).toEqual(valid);
    await fs.unlink(file);
    await fs.symlink('missing', file);
    await expect(store.save(cost('second'))).rejects.toThrow();
    expect(await fs.readlink(file)).toBe('missing');
    expect(await fs.readFile(alternate)).toEqual(valid);
    await fs.unlink(file);
    await store.saveBatch([cost('second')]);
    expect((await read(alternate)).entries.map(row => row.id)).toEqual(['first', 'second']);
    expect((await store.findByPeriod(occurredAt, occurredAt)).map(row => row.id)).toEqual(['first', 'second']);
    expect(await fs.readdir(path.dirname(file))).toEqual(['entries.yaml']);
  });

  it('leaves the month intact after a failed read or rename and accepts a retry once', async () => {
    await store.save(cost('a'));
    const before = await fs.readFile(file);
    const fail = () => { throw Object.assign(new Error('private'), { code: 'EIO' }); };
    for (const operation of ['readFileSync', 'renameSync']) {
      const interrupted = vi.spyOn(sync, operation).mockImplementationOnce(fail);
      try {
        const error = await store.saveBatch([cost('b')]).catch(value => value);
        expect(error).toMatchObject({ name: 'InfrastructureError' });
        expect(error.message).not.toContain(dataRoot);
        expect(error.context).not.toHaveProperty('cause');
      }
      finally { interrupted.mockRestore(); }
      expect(await fs.readFile(file)).toEqual(before);
    }
    await store.saveBatch([cost('b')]);
    await store.save(cost('b'));
    expect((await read(file)).entries.map(row => row.id)).toEqual(['a', 'b']);
  });

  it('retries a batch split across months without duplicating the month already committed', async () => {
    const next = path.join(dataRoot, '2026-09', 'entries.yml');
    await fs.mkdir(path.dirname(next));
    await fs.writeFile(next, 'entries: [');
    const latest = { id: 'b', occurredAt: '2026-09-01T00:00:00Z', amount: 4 };
    const batch = [cost('a'), { ...latest, toJSON: () => latest }];
    await expect(store.saveBatch(batch)).rejects.toThrow();
    expect(await fs.readFile(next, 'utf8')).toBe('entries: [');
    expect((await read(file)).entries.map(row => row.id)).toEqual(['a']);
    await fs.writeFile(next, 'entries: []');
    await store.saveBatch(batch);
    expect((await read(file)).entries.map(row => row.id)).toEqual(['a']);
    expect(await read(next)).toEqual({ entries: [latest] });
  });
});
