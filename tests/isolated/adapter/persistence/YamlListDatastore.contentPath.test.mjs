// tests/isolated/adapter/persistence/YamlListDatastore.contentPath.test.mjs
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlListDatastore } from "../../../../__capabilities/content-catalog/server/adapters/persistence/YamlListDatastore.mjs";
import { ListConfigCodec } from "../../../../__capabilities/content-catalog/server/adapters/providers/list/ListConfigCodec.mjs";

/**
 * Proves YamlListDatastore (task 11) resolves list storage under
 * {dataDir}/content/lists/<type>/, rather than nesting it under a household
 * configuration tree.
 */
describe('YamlListDatastore content/lists path resolution', () => {
  it('_getListsBaseDir uses the injected data root', () => {
    const store = new YamlListDatastore({
      dataDir: '/fake/data', listConfigCodec: ListConfigCodec,
    });

    const base = store._getListsBaseDir();
    expect(base).toBe('/fake/data/content/lists');
  });

  it('_getListPath resolves a type/name file under content/lists/', () => {
    const store = new YamlListDatastore({
      dataDir: '/fake/data', listConfigCodec: ListConfigCodec,
    });

    expect(store._getListPath('menus', 'fhe.yml')).toBe('/fake/data/content/lists/menus/fhe.yml');
  });

  it('getOverview returns semantic summaries without exposing storage paths', () => {
    const store = new YamlListDatastore({
      dataDir: '/fake/data', listConfigCodec: ListConfigCodec,
    });

    const overview = store.getOverview();
    expect(overview.find((o) => o.type === 'menus')).toEqual({ type: 'menus', count: 0 });
  });
});

describe('list creation and updates', () => {
  let dataDir, menus, store;
  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-lists-'));
    menus = path.join(dataDir, 'content/lists/menus');
    fs.mkdirSync(menus, { recursive: true });
    store = new YamlListDatastore({ dataDir, listConfigCodec: ListConfigCodec });
  });
  afterEach(() => { vi.restoreAllMocks(); fs.rmSync(dataDir, { recursive: true, force: true }); });

  it('keeps a legacy bare list and its extra item fields under the original extension', () => {
    const file = path.join(menus, 'sample.yaml');
    const source = '- {label: Books, input: "books:one", extra: {kind: old}}\n';
    fs.writeFileSync(file, source);
    expect(store.createList('menus', 'sample')).toBe(false);
    expect(fs.readFileSync(file, 'utf8')).toBe(source);
    const list = store.getList('menus', 'sample');
    store.saveList('menus', 'sample', null, { ...list, title: 'Updated' });
    // The editor's compatibility view omits unknown fields. Check the stored
    // bytes independently, so normalization cannot hide a dropped field.
    expect(yaml.load(fs.readFileSync(file, 'utf8'))).toMatchObject({ title: 'Updated', items: yaml.load(source) });
    expect(store.getList('menus', 'sample').title).toBe('Updated');
    expect(fs.readdirSync(menus)).toEqual(['sample.yaml']);
  });
  it('does not create over a blank or damaged list or save on top of it', () => {
    for (const ext of ['yml', 'yaml']) {
      const file = path.join(menus, 'sample.' + ext);
      for (const source of ['items: [unclosed', 'null', '', 'false']) {
        fs.writeFileSync(file, source);
        expect(store.createList('menus', 'sample')).toBe(false);
        expect(() => store.saveList('menus', 'sample', null, { sections: [] })).toThrow();
        expect(fs.readFileSync(file, 'utf8')).toBe(source);
        expect(fs.readdirSync(menus)).toEqual([path.basename(file)]);
      }
      fs.unlinkSync(file);
    }
    expect(store.createList('menus', 'sample')).toBe(true);
    expect(store.createList('menus', 'sample')).toBe(false);
  });
  it('refuses to create a list over or beside an unavailable link', () => {
    for (const ext of ['yml', 'yaml']) {
      const file = path.join(menus, 'sample.' + ext);
      fs.symlinkSync('absent.yml', file);
      expect(() => store.createList('menus', 'sample')).toThrow(expect.objectContaining({ code: 'YAML_DANGLING_LINK' }));
      expect(fs.readlinkSync(file)).toBe('absent.yml');
      expect(fs.readdirSync(menus)).toEqual([path.basename(file)]);
      fs.unlinkSync(file);
    }
  });
  it('keeps unrecognized document fields on a settings change without exposing them in the editor', () => {
    const file = path.join(menus, 'sample.yml');
    const stored = { extra: { layout: 'old' }, sections: [{ items: [{ label: 'Books', input: 'books:one', future: 7 }] }] };
    fs.writeFileSync(file, yaml.dump(stored));
    const list = store.getList('menus', 'sample');
    expect(list).not.toHaveProperty('extra');
    expect(list.sections[0].items[0]).not.toHaveProperty('future');
    store.saveList('menus', 'sample', null, { ...list, title: 'Updated' });
    expect(yaml.load(fs.readFileSync(file, 'utf8'))).toEqual({ ...stored, title: 'Updated' });
  });
  it('refuses to save over an unreadable menu', () => {
    const file = path.join(menus, 'sample.yml');
    fs.writeFileSync(file, 'items: []');
    const read = fs.readFileSync;
    vi.spyOn(fs, 'readFileSync').mockImplementation((name, ...args) => {
      if (name === file) throw Object.assign(new Error('read failed'), { code: 'EIO' });
      return read(name, ...args);
    });
    expect(store.createList('menus', 'sample')).toBe(false);
    expect(() => store.saveList('menus', 'sample', null, { sections: [] })).toThrow(/read failed/);
    expect(read(file, 'utf8')).toBe('items: []');
  });
});
