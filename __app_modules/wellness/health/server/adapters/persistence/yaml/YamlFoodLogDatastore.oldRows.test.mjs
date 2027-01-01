import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlFoodLogDatastore } from './YamlFoodLogDatastore.mjs';

// L18.8: the first food log store is gone. Its rows stay in households' files,
// so the store in use has to read them and must never rewrite one it cannot read.
const UUID = '11111111-1111-4111-8111-111111111111';
const ITEM = { id: 'item000001', uuid: UUID, label: 'Oats', grams: 40, unit: 'g', amount: 40, color: 'green', calories: 150, protein: 5, carbs: 27, fat: 3 };
const row = (id, extra = {}) => ({
  id, userId: 'alice', conversationId: 'alice', status: 'accepted', text: 'oats', meal: { date: '2026-01-05', time: 'morning' },
  items: [ITEM], questions: [], nutrition: {}, metadata: {}, timezone: 'UTC',
  createdAt: '2026-01-05 08:00:00', updatedAt: '2026-01-05 08:01:00', acceptedAt: '2026-01-05 08:02:00', ...extra,
});
const { uuid: _uuid, ...ITEM_WITHOUT_UUID } = ITEM;
const ROWS = {
  accept0001: row('accept0001'),
  delete0001: row('delete0001', { status: 'deleted' }),
  nouuid0001: row('nouuid0001', { items: [ITEM_WITHOUT_UUID] }),
  foodda0001: {
    id: 'foodda0001', status: 'accepted', message_id: 7, createdAt: '2026-01-05 08:00:00',
    food_data: { date: '2026-01-05', time: 'morning', text: 'oats', food: [{ uuid: UUID, item: 'Oats', amount: 40, unit: 'g', noom_color: 'green' }] },
  },
  short: row('short'),
};

let root;
let file;
let warnings;
let store;
const onDisk = () => yaml.load(fs.readFileSync(file, 'utf8'));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'food-log-old-rows-'));
  file = path.join(root, 'alice/lifelog/nutrition/nutrilog.yml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, yaml.dump(ROWS));
  warnings = [];
  store = new YamlFoodLogDatastore({
    configService: { getUserDir: (id) => path.join(root, id) }, timezone: 'UTC',
    logger: { debug() {}, info() {}, warn: (event, data) => warnings.push({ event, ...data }) },
  });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('food log rows written by the first store (L18.8)', () => {
  it('keeps unknown fields on the edited log, meal, metadata and surviving items by id', async () => {
    const original = row('accept0001', {
      laterField: { source: 'other' }, conversationId: 'device:alice',
      meal: { ...ROWS.accept0001.meal, laterMeal: 1 },
      metadata: { laterMetadata: ['kept'], quickInput: { id: 'old' }, quarantined: true },
      items: [
        { ...ITEM_WITHOUT_UUID, id: 'item000002', laterItem: 'removed' },
        { ...ITEM, laterItem: 'kept', settled: false },
      ],
    });
    fs.writeFileSync(file, yaml.dump({ accept0001: original }));
    const log = await store.findById('alice', 'accept0001');
    const edited = log.with({
      conversationId: 'alice', metadata: { source: 'manual' },
      meal: { ...log.meal, time: 'night' }, items: [{ ...ITEM, label: 'New oats' }],
    }, new Date('2026-01-05T12:00:00Z'));
    await store.save(edited);
    const saved = onDisk().accept0001;
    expect(saved).toMatchObject({
      laterField: original.laterField, meal: { time: 'night', laterMeal: 1 },
      metadata: { laterMetadata: ['kept'], source: 'manual' },
      items: [{ id: ITEM.id, label: 'New oats', laterItem: 'kept' }],
    });
    expect(saved).not.toHaveProperty('conversationId');
    expect(saved.metadata).not.toHaveProperty('quickInput');
    expect(saved.metadata).not.toHaveProperty('quarantined');
    expect(saved.items[0]).not.toHaveProperty('settled');
  });

  it('keeps the item uuid and the accepted date through a read and a save', async () => {
    const log = await store.findById('alice', 'accept0001');
    expect([log.status, log.acceptedAt]).toEqual(['accepted', '2026-01-05 08:02:00']);
    expect(log.items[0].uuid).toBe(UUID);
    await store.save(log);
    expect(onDisk().accept0001).toMatchObject({ acceptedAt: '2026-01-05 08:02:00', items: [{ id: ITEM.id, uuid: UUID }] });
  });

  it('keeps a deleted row as a tombstone, out of the accepted rows', async () => {
    expect((await store.findById('alice', 'delete0001')).status).toBe('deleted');
    expect((await store.findAccepted('alice')).map((log) => log.id)).not.toContain('delete0001');
    expect(onDisk().delete0001).toEqual(ROWS.delete0001);
  });

  it('reads an item without a uuid by its id and makes no uuid up', async () => {
    const [item] = (await store.findById('alice', 'nouuid0001')).items;
    expect([item.id, item.label]).toEqual([ITEM.id, 'Oats']);
    expect(item.uuid ?? null).toBeNull();
  });

  it('dates an accepted food_data row by when it was made, never by when it is read', async () => {
    fs.writeFileSync(file, yaml.dump({ foodda0001: { ...ROWS.foodda0001, chat_id: 'device:alice', laterField: true } }));
    const log = await store.findById('alice', 'foodda0001');
    expect([log.status, log.acceptedAt, log.updatedAt, log.meal.date])
      .toEqual(['accepted', '2026-01-05 08:00:00', '2026-01-05 08:00:00', '2026-01-05']);
    expect(log.items[0].uuid).toBe(UUID);
    await store.save(log);
    const saved = onDisk().foodda0001;
    expect(saved).toMatchObject({
      laterField: true, conversationId: 'device:alice', metadata: { messageId: '7' },
      items: [{ uuid: UUID }], acceptedAt: ROWS.foodda0001.createdAt,
    });
    expect(saved).not.toHaveProperty('food_data');
    expect(saved).not.toHaveProperty('message_id');
    expect(saved).not.toHaveProperty('chat_id');
  });

  it('warns of a row it cannot read, and a save beside it leaves every other row as it was', async () => {
    expect(await store.findById('alice', 'short')).toBeNull();
    expect(warnings).toMatchObject([{ event: 'YamlFoodLogDatastore.hydrate.failed', id: 'short' }]);
    await store.save(await store.findById('alice', 'accept0001'));
    const { accept0001: _saved, ...others } = onDisk();
    const { accept0001: _source, ...sources } = ROWS;
    expect(others).toEqual(sources);
  });

  it('rejects a save that could not be written, instead of answering with the log', async () => {
    const log = await store.findById('alice', 'accept0001');
    fs.renameSync(path.join(root, 'alice'), path.join(root, 'kept'));
    fs.writeFileSync(path.join(root, 'alice'), 'not a folder');
    await expect(store.save(log)).rejects.toThrow();
    expect(yaml.load(fs.readFileSync(path.join(root, 'kept/lifelog/nutrition/nutrilog.yml'), 'utf8'))).toEqual(ROWS);
  });

  it('asking for one status answers as reading everything and choosing would', async () => {
    const all = await store.findAll('alice');
    for (const status of ['accepted', 'deleted', 'pending']) {
      expect((await store.findAll('alice', { status })).map((log) => log.id))
        .toEqual(all.filter((log) => log.status === status).map((log) => log.id));
    }
  });
});

describe('a food log file that cannot be used', () => {
  it.each([['malformed YAML', 'accept0001: { id: "open\n'], ['a list', '- id: accept0001\n'], ['a date', '2026-01-05\n'], ['binary', '!!binary aGk=\n'], ['nothing', '']])(
    'is never saved over when it holds %s', async (_name, body) => {
      const log = await store.findById('alice', 'accept0001');
      fs.writeFileSync(file, body);
      await expect(store.save(log)).rejects.toThrow();
      await expect(store.archiveOldLogs('alice')).rejects.toThrow();
      expect(fs.readFileSync(file, 'utf8')).toBe(body);
      expect(fs.readdirSync(path.dirname(file))).toEqual(['nutrilog.yml']);
    },
  );

  it('keeps fields it does not know on the rows it only moves to an archive', async () => {
    fs.writeFileSync(file, yaml.dump({ old: row('accept0001', { laterField: { kept: true } }) }));
    await store.archiveOldLogs('alice');
    const archived = yaml.load(fs.readFileSync(path.join(path.dirname(file), 'archives/nutrilog/2026-01.yml'), 'utf8'));
    expect(archived).toEqual({ old: row('accept0001', { laterField: { kept: true } }) });
    expect(onDisk()).toEqual({});
  });

  it('keeps unknown fields after an archived log is edited and returned to the same month', async () => {
    const extra = { laterField: true, metadata: { laterMetadata: 'retained' } };
    fs.writeFileSync(file, yaml.dump({ accept0001: row('accept0001', extra) }));
    await store.archiveOldLogs('alice');
    await store.updateStatus('alice', 'accept0001', 'deleted');
    await store.archiveOldLogs('alice');
    const archived = yaml.load(fs.readFileSync(path.join(path.dirname(file), 'archives/nutrilog/2026-01.yml'), 'utf8'));
    expect(archived.accept0001).toMatchObject({ ...extra, status: 'deleted' });
  });
});
