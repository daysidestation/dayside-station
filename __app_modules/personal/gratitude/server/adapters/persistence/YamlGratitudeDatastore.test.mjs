// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { YamlGratitudeDatastore } from './YamlGratitudeDatastore.mjs';

describe('personal gratitude board', () => {
  let dir, data, store;
  const item = { id: 'one', text: 'Rain' };
  const selection = { id: 's', userId: 'member', item, datetime: '2026-12-01T00:00:00Z', printed: [] };
  const file = key => path.join(dir, 'home', 'gratitude', key + '.yml');
  const stored = key => data.household.read('gratitude/' + key + '.yml', 'home');
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gratitude-board-'));
    fs.mkdirSync(path.dirname(file('options.gratitude')), { recursive: true });
    data = new DataService({ configService: { getHouseholdPath: (rel, home) => path.join(dir, home, rel) } });
    store = new YamlGratitudeDatastore({ dataService: data, logger: {} });
  });
  afterEach(() => { vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });

  it('starts missing lists with the ordinary item and selection shapes', async () => {
    await store.addOption('home', 'hopes', item);
    await store.addSelection('home', 'gratitude', selection);
    await store.addDiscarded('home', 'gratitude', item);
    expect(stored('options.hopes')).toEqual([item]);
    expect(stored('selections.gratitude')).toEqual([selection]);
    expect(stored('discarded.gratitude')).toEqual([item]);
  });

  it('retains legacy selections without print history and extra fields when updating and recycling rows', async () => {
    const older = { ...selection, item: { ...item, source: 'prior' }, extra: { group: 'old' } };
    delete older.printed;
    fs.writeFileSync(file('selections.gratitude'), JSON.stringify([older]));
    await store.markAsPrinted('home', 'gratitude', ['s'], 'now');
    expect(stored('selections.gratitude')).toEqual([{ ...older, printed: ['now'] }]);
    const discarded = [{ ...item, extra: { group: 'old' } }, { id: 'two', text: 'Sun' }];
    fs.writeFileSync(file('discarded.hopes'), JSON.stringify(discarded));
    const [kept] = await store.getDiscarded('home', 'hopes');
    await store.setOptions('home', 'discarded.hopes', [kept]);
    expect(stored('discarded.hopes')).toEqual([discarded[0]]);
    await store.setOptions('home', 'options.hopes', [kept]);
    expect(stored('options.hopes')).toEqual([discarded[0]]);
  });

  it('refuses to replace damaged board lists even after a display read', async () => {
    for (const source of ['- [unclosed', 'old: one', 'null', '', 'false']) {
      for (const key of ['options', 'selections', 'discarded']) fs.writeFileSync(file(key + '.gratitude'), source);
      expect(await store.getOptions('home', 'gratitude')).toEqual([]);
      expect(await store.getSelections('home', 'gratitude')).toEqual([]);
      expect(await store.getDiscarded('home', 'gratitude')).toEqual([]);
      await expect(store.addOption('home', 'gratitude', item)).rejects.toThrow();
      await expect(store.removeOption('home', 'gratitude', item.id)).rejects.toThrow();
      await expect(store.setOptions('home', 'options.gratitude', [])).rejects.toThrow();
      await expect(store.addSelection('home', 'gratitude', selection)).rejects.toThrow();
      await expect(store.addSelectionIfAbsent('home', 'gratitude', selection)).rejects.toThrow();
      await expect(store.removeSelection('home', 'gratitude', selection.id)).rejects.toThrow();
      await expect(store.markAsPrinted('home', 'gratitude', ['s'], 'now')).rejects.toThrow();
      await expect(store.addDiscarded('home', 'gratitude', item)).rejects.toThrow();
      for (const key of ['options', 'selections', 'discarded']) expect(fs.readFileSync(file(key + '.gratitude'), 'utf8')).toBe(source);
    }
  });

  it('refuses an unreadable list without losing existing data', async () => {
    const target = file('options.hopes');
    const source = '- {id: old, text: Sun}\n';
    fs.writeFileSync(target, source);
    const read = fs.readFileSync;
    const denied = vi.spyOn(fs, 'readFileSync').mockImplementation((name, ...args) => {
      if (name === target) throw Object.assign(new Error('read failed'), { code: 'EIO' });
      return read(name, ...args);
    });
    expect(await store.getOptions('home', 'hopes')).toEqual([]);
    await expect(store.addOption('home', 'hopes', item)).rejects.toThrow();
    denied.mockRestore();
    expect(fs.readFileSync(target, 'utf8')).toBe(source);
  });

  it('reports a failed write without losing existing data', async () => {
    const target = file('options.hopes');
    const source = '- {id: old, text: Sun}\n';
    fs.writeFileSync(target, source);
    vi.spyOn(data.household, 'write').mockReturnValue(false);
    await expect(store.addOption('home', 'hopes', item)).rejects.toThrow(/write failed/i);
    expect(fs.readFileSync(target, 'utf8')).toBe(source);
  });

  it('leaves an older selection intact when it cannot return the removed item', async () => {
    const target = file('selections.gratitude');
    const source = JSON.stringify([{ id: 'old', legacy: { text: 'Only copy' } }, selection]);
    fs.writeFileSync(target, source);
    await expect(store.removeSelection('home', 'gratitude', 'old')).rejects.toThrow();
    expect(fs.readFileSync(target, 'utf8')).toBe(source);
  });

  it('refuses to reset an unrecognized print history while marking several selections', async () => {
    const target = file('selections.gratitude');
    for (const printed of [{ old: 'first' }, 'first', null]) {
      const source = JSON.stringify([selection, { ...selection, id: 'old', printed }]);
      fs.writeFileSync(target, source);
      await expect(store.markAsPrinted('home', 'gratitude', ['s', 'old'], 'now')).rejects.toThrow(/print/i);
      expect(fs.readFileSync(target, 'utf8')).toBe(source);
    }
  });

  it('checks the current board and incoming lists before restoring any section', async () => {
    const target = file('options.gratitude');
    const source = '- {id: old, text: Sun}\n';
    fs.writeFileSync(target, source);
    const options = { gratitude: [item] };
    await expect(store.restoreSnapshot('home', { options, discarded: { hopes: {} } })).rejects.toThrow();
    expect(fs.readFileSync(target, 'utf8')).toBe(source);
    const damaged = file('discarded.hopes');
    fs.writeFileSync(damaged, 'broken: [');
    await expect(store.restoreSnapshot('home', { options, discarded: { hopes: [] } })).rejects.toThrow();
    expect(fs.readFileSync(target, 'utf8')).toBe(source);
    expect(fs.readFileSync(damaged, 'utf8')).toBe('broken: [');
    expect(await store.listSnapshots('home')).toEqual([]);
  });
});
