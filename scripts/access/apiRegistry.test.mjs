// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import yaml from 'js-yaml';
import { registryEntries, registeredSources } from '#system/config/apiRegistry.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { contractTree, declarationsAt, tree } from './contract-tree.mjs';

const registry = '__contracts/api.manifest.yml';
const helper = '__backend/src/0_system/config/apiRegistry.mjs';
const entry = owner => ({ owner, source: owner + '/api.contract.yml' });
const nfc = entry('__capabilities/device-dispatch');
const browser = entry('frontend');
const manifest = contracts => JSON.stringify({ version: 1, contracts });

test("rejects an unregistered sibling", async () => {
  expect(() => registeredSources([{owner:'a',source:'a/api.contract.yml'}],['a/api.contract.yml','b/api.contract.yml'])).toThrow(/b\/api\.contract/)
})

test('reconciles every tracked owner with the registry and its selected Git declaration', () => {
  const { paths, read } = contractTree(tree('HEAD'));
  const tracked = paths.filter(path => path.endsWith('/api.contract.yml'));
  const contracts = registryEntries(yaml.load(readFileSync(registry, 'utf8')));
  const sources = registeredSources(contracts, paths);
  expect([...sources.values()].sort()).toEqual(tracked.sort());
  expect(declarationsAt(paths, read).map(row => row.owner).sort()).toEqual([...sources.keys()].sort());
}, 30000);

test('rejects stale, duplicate, escaping, mismatched and over-specified entries', () => {
  expect(() => registeredSources([browser], [])).toThrow(/frontend/);
  expect(() => registeredSources([browser, browser], [browser.source])).toThrow(/duplicate/i);
  expect(() => registeredSources([browser], [browser.source, browser.source])).toThrow(/duplicate/i);
  for (const invalid of [entry('../frontend'), entry('/tmp'), entry('tools/../frontend'),
    { ...browser, source: nfc.source }, { ...browser, operations: [] }]) {
    expect(() => registeredSources([invalid], [invalid.source])).toThrow();
  }
  expect(() => registeredSources([], ['api.contract.yml'])).toThrow();
});

test('reads historical declarations from that tree alone and validates versioned trees', () => {
  const { read } = contractTree(tree('HEAD'));
  const declaration = read(nfc.source);
  const selected = source => declarationsAt([helper, registry, nfc.source],
    path => path === registry ? source : declaration);
  expect(declarationsAt([nfc.source], () => declaration)).toEqual(selected(manifest([nfc])));
  expect(() => selected(manifest([browser]))).toThrow();
  expect(() => selected(manifest([entry('scripts/access')]))).toThrow(/owner root/);
  expect(() => selected('version: 2\ncontracts: []')).toThrow();
  expect(() => selected('version: 1\nversion: 1\ncontracts: []')).toThrow(/YAML/);
  expect(() => declarationsAt([helper, nfc.source], () => declaration)).toThrow(/manifest/);
  expect(() => declarationsAt([registry, browser.source],
    path => path === registry ? manifest([browser]) : declaration)).toThrow(/Wrong owner/);
});

test('leaves disabled files unread and rejects escaping symlinks for installed owners', ({ onTestFinished }) => {
  const temp = mkdtempSync(join(tmpdir(), 'api-registry-'));
  onTestFinished(() => rmSync(temp, { recursive: true, force: true }));
  const root = join(temp, 'installation');
  mkdirSync(join(root, '__contracts'), { recursive: true });
  mkdirSync(join(root, 'frontend'));
  writeFileSync(join(root, registry), manifest([nfc, browser]));
  writeFileSync(join(root, browser.source), 'owner: frontend');
  // The disabled device-dispatch directory does not exist in this installation.
  expect(loadContractManifests(['frontend'], root)).toEqual([{ owner: 'frontend' }]);
  expect(() => loadContractManifests(['tools'], root)).toThrow(/unregistered/i);
  mkdirSync(join(root, '__capabilities'));
  writeFileSync(join(temp, 'api.contract.yml'), 'owner: ' + nfc.owner);
  symlinkSync(temp, join(root, nfc.owner), 'dir');
  expect(() => loadContractManifests([nfc.owner], root)).toThrow(/escapes/);
});
