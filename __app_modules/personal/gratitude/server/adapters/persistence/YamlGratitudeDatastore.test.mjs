// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { YamlGratitudeDatastore } from './YamlGratitudeDatastore.mjs';
import { createGratitudeServices } from '../../composition/createGratitudeServices.mjs';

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

  it('shows intact rows without allowing edits to a list with one invalid item', async () => {
    const logger = { warn: vi.fn() };
    const board = new YamlGratitudeDatastore({ dataService: data, logger });
    const raw = JSON.stringify([item, { text: 'private-fixture' }]);
    fs.writeFileSync(file('options.gratitude'), raw);
    expect(await board.getOptions('home', 'gratitude')).toMatchObject([item]);
    expect(logger.warn).toHaveBeenCalled();
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('private-fixture');
    await expect(board.addOption('home', 'gratitude', { id: 'two', text: 'Sun' })).rejects.toThrow();
    expect(fs.readFileSync(file('options.gratitude'), 'utf8')).toBe(raw);
  });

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
    await expect(store.restoreSnapshot('home', { options: { hopes: [] } })).rejects.toMatchObject({ code: 'PERSISTENCE_ERROR' });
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

  it('keeps bootstrap readable without recycling into a damaged options list or logging its contents', async () => {
    const logger = { warn: vi.fn() };
    const { gratitudeService } = createGratitudeServices({ dataService: data, logger });
    const bad = '- [private-value';
    fs.writeFileSync(file('options.gratitude'), bad);
    fs.writeFileSync(file('discarded.gratitude'), JSON.stringify([item]));
    fs.writeFileSync(file('options.hopes'), JSON.stringify([item]));
    const result = await gratitudeService.bootstrap('home');
    expect(result.options).toEqual({ gratitude: [], hopes: [item] });
    expect(result.discarded.gratitude).toEqual([item]);
    expect(stored('discarded.gratitude')).toEqual([item]);
    expect(fs.readFileSync(file('options.gratitude'), 'utf8')).toBe(bad);
    expect(logger.warn).toHaveBeenCalled();
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('private-value');
    fs.writeFileSync(file('options.gratitude'), '[]');
    await expect(gratitudeService.getOptions('home', 'gratitude')).resolves.toHaveLength(1);
    expect(stored('discarded.gratitude')).toEqual([]);
  });

  it('does not record a selection when its options cannot be read for removal', async () => {
    const { gratitudeService } = createGratitudeServices({ dataService: data, logger: {} });
    fs.writeFileSync(file('options.gratitude'), 'bad: [');
    const select = () => gratitudeService.addSelection('home', 'gratitude', 'member', item, selection.datetime);
    await expect(select()).rejects.toMatchObject({ code: 'PERSISTENCE_ERROR' });
    expect(fs.existsSync(file('selections.gratitude'))).toBe(false);
    await expect(gratitudeService.discardItem('home', 'gratitude', item)).rejects.toMatchObject({ code: 'PERSISTENCE_ERROR' });
    expect(fs.existsSync(file('discarded.gratitude'))).toBe(false);
    fs.writeFileSync(file('options.gratitude'), JSON.stringify([item]));
    await select();
    expect(stored('selections.gratitude')).toHaveLength(1);
    expect(stored('options.gratitude')).toEqual([]);
  });

  it('keeps discarded items available when recycling cannot write the options', async () => {
    const logger = { warn: vi.fn() };
    const { gratitudeService } = createGratitudeServices({ dataService: data, logger });
    fs.writeFileSync(file('discarded.gratitude'), JSON.stringify([item]));
    vi.spyOn(data.household, 'write').mockReturnValue(false);
    const result = await gratitudeService.bootstrap('home');
    expect(result.options.gratitude).toEqual([]);
    expect(stored('discarded.gratitude')).toEqual([item]);
    expect(logger.warn).toHaveBeenCalledWith('gratitude.options.recycle-failed', { category: 'gratitude', code: 'PERSISTENCE_ERROR' });
  });

  it('captures stored rows unchanged and refuses to save the display fallback as a snapshot', async () => {
    const { gratitudeService } = createGratitudeServices({ dataService: data, logger: {} });
    const discarded = [{ ...item, extra: { group: 'old' } }];
    fs.writeFileSync(file('discarded.hopes'), JSON.stringify(discarded));
    const { id } = await gratitudeService.saveSnapshot('home', selection.datetime);
    const saved = await store.loadSnapshot('home', id);
    expect(saved.discarded.hopes).toEqual(discarded);
    expect(saved.options.hopes).toEqual([]);
    expect(stored('discarded.hopes')).toEqual(discarded);
    fs.writeFileSync(file('selections.gratitude'), 'bad: [');
    await expect(gratitudeService.saveSnapshot('home', selection.datetime)).rejects.toMatchObject({ code: 'PERSISTENCE_ERROR' });
    expect(await store.listSnapshots('home')).toHaveLength(1);
  });

  it('checks incoming lists before restoring any section', async () => {
    const target = file('options.gratitude');
    const source = '- {id: old, text: Sun}\n';
    fs.writeFileSync(target, source);
    const options = { gratitude: [item] };
    await expect(store.restoreSnapshot('home', { options, discarded: { hopes: {} } })).rejects.toThrow();
    expect(fs.readFileSync(target, 'utf8')).toBe(source);
    await expect(store.restoreSnapshot('home', { options, discarded: { hopes: [null] } })).rejects.toThrow();
    await expect(store.restoreSnapshot('home', { options, selections: { hopes: [{ id: 'no-item' }] } })).rejects.toThrow();
    await expect(store.restoreSnapshot('home', { options, selections: { hopes: [{ ...selection, printed: 'old' }] } })).rejects.toThrow();
    expect(fs.readFileSync(target, 'utf8')).toBe(source);
    expect(await store.listSnapshots('home')).toEqual([]);
  });

  it('keeps blank and invalid lists as byte copies and refuses stale copies with different bytes', async () => {
    const target = file('options.hopes');
    for (const source of ['', 'null', 'old: one', '[null]']) {
      fs.writeFileSync(target, source);
      await store.restoreSnapshot('home', { options: { hopes: [item] } });
      expect(stored('options.hopes')).toEqual([item]);
      const copies = fs.readdirSync(path.dirname(target)).filter(name => name.includes('.unreadable-'));
      const copy = copies.map(name => path.join(path.dirname(target), name))
        .find(name => fs.readFileSync(name, 'utf8') === source);
      expect(copy).toBeDefined();
      fs.writeFileSync(copy, 'changed');
      fs.writeFileSync(target, source);
      await expect(store.restoreSnapshot('home', { options: { hopes: [] } })).rejects.toMatchObject({ code: 'PERSISTENCE_ERROR' });
      expect(fs.readFileSync(target, 'utf8')).toBe(source);
    }
    expect(await store.listSnapshots('home')).toEqual([]);
  });

  it('restores a named snapshot over a damaged list only after keeping its bytes and leaves unrelated damage alone', async () => {
    const target = file('selections.gratitude');
    const damaged = Buffer.from('# original\n- [private-value');
    fs.writeFileSync(target, damaged);
    fs.writeFileSync(file('options.hopes'), JSON.stringify([item]));
    fs.writeFileSync(file('discarded.hopes'), '');
    const logger = { warn: vi.fn() };
    const { gratitudeService } = createGratitudeServices({ dataService: data, logger });
    await store.saveSnapshot('home', { id: 'repair', selections: { gratitude: [selection] }, options: { hopes: [] } });
    await gratitudeService.restoreSnapshot('home', 'repair');
    expect(stored('selections.gratitude')).toEqual([selection]);
    const copies = fs.readdirSync(path.dirname(target)).filter(name => name.includes('.unreadable-'));
    expect(copies).toHaveLength(1);
    expect(fs.readFileSync(path.join(path.dirname(target), copies[0]))).toEqual(damaged);
    expect(fs.readFileSync(file('discarded.hopes'), 'utf8')).toBe('');
    expect(logger.warn).toHaveBeenCalled();
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('private-value');
    const before = (await store.listSnapshots('home')).find(entry => entry.id.startsWith('before-restore'));
    const undo = await store.loadSnapshot('home', before.id);
    expect(undo.options.hopes).toEqual([item]);
    expect(undo.selections?.gratitude).toBeUndefined();
    expect(undo.discarded?.hopes).toBeUndefined();
    await gratitudeService.restoreSnapshot('home', before.id);
    expect(stored('options.hopes')).toEqual([item]);
    expect(stored('selections.gratitude')).toEqual([selection]);
  });

  it('leaves all lists intact if the damaged target cannot be copied', async () => {
    const current = file('options.gratitude');
    fs.writeFileSync(current, '[]');
    const damaged = file('discarded.hopes');
    fs.writeFileSync(damaged, 'private-value: [');
    vi.spyOn(fs, 'copyFileSync').mockImplementation(() => { throw new Error('private-value'); });
    await expect(store.restoreSnapshot('home', { options: { gratitude: [item] }, discarded: { hopes: [] } }))
      .rejects.toMatchObject({ code: 'PERSISTENCE_ERROR', message: expect.not.stringContaining('private-value') });
    expect(fs.readFileSync(current, 'utf8')).toBe('[]');
    expect(fs.readFileSync(damaged, 'utf8')).toBe('private-value: [');
    expect(await store.listSnapshots('home')).toEqual([]);
  });
});
