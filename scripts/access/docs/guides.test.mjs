import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import yaml from 'js-yaml';
import { expect, test } from 'vitest';
import { normalize, registeredRows } from './model.mjs';
import { resolveGuides, registeredGuides, affectedGuides } from './guides.mjs';
import { previewPilot } from './pilot.mjs';

const read = path => readFileSync(path, 'utf8');
const owner = '__capabilities/device-dispatch';
const tag = 'nfc.household~read';
const map = 'nfc.household~map';
const rows = normalize([yaml.load(read(owner + '/api.contract.yml'))])
  .filter(row => [tag, map].includes(row.id)).map(row => ({ ...row,
    publication: { visibility: 'published' },
    documentation: { guide: row.id === tag ? 'guide.tags' : 'guide.assign-tag' } }));
const guide = (overrides = {}, body = '# List tags') => '---\n' + yaml.dump({
  id: 'guide.tags', audience: 'self-hoster', publication: 'published',
  operations: [tag], related: [], ...overrides,
}) + '---\n' + body;
const guideWithMissingRead = guide();

test("identifies the exact guide broken by a renamed selector", async () => {
  expect(() => resolveGuides({'guides/tag.md':guideWithMissingRead}, [])).toThrow(/guide.tags.*nfc.household~read/)
})

const files = {
  'guides/tag.md': guide(),
  'guides/assign.md': guide({ id: 'guide.assign-tag', operations: [map], related: ['guide.tags'] },
    '[List](guide.tags#list-tags) and [assign](nfc.household~map)'),
};

test('resolves prerequisites and indexes affected journeys in both directions', () => {
  const guides = resolveGuides(files, rows);
  expect(guides.find(g => g.id === 'guide.assign-tag').operations.sort()).toEqual([map, tag]);
  expect(affectedGuides(guides, tag)).toEqual(['guide.assign-tag', 'guide.tags']);
  expect(affectedGuides(guides, map)).toEqual(['guide.assign-tag']);
});

test('follows related operations transitively and refuses unpublished prerequisites', () => {
  const extra = { ...rows[0], id: 'sample.extra', documentation: {} };
  const chain = rows.map(row => row.id === tag
    ? { ...row, documentation: { ...row.documentation, related: [extra.id] } } : row);
  expect(affectedGuides(resolveGuides(files, [...chain, extra]), extra.id)).toEqual(['guide.assign-tag', 'guide.tags']);
  expect(() => resolveGuides(files, chain)).toThrow(/guide.tags.*sample.extra/);
});

test('rejects operation dependency cycles but allows shared prerequisites', () => {
  const dependencies = (readDeps, mapDeps) => rows.map(row => ({
    ...row, documentation: { ...row.documentation, related: row.id === tag ? readDeps : mapDeps },
  }));
  expect(() => resolveGuides(files, dependencies([map], [tag])))
    .toThrow(/guide.tags.*operation cycle.*nfc.household~read/);
  expect(() => resolveGuides(files, dependencies([], [map])))
    .toThrow(/guide.assign-tag.*operation cycle.*nfc.household~map/);
  expect(affectedGuides(resolveGuides(files, dependencies([], [tag])), tag))
    .toEqual(['guide.assign-tag', 'guide.tags']);
});

test('checks published owner notes against the declaring contract and its anchors', () => {
  const note = owner + '/api.docs/revisions.md';
  const input = { ...files, [note]: guide({ id: 'note.revisions' }, '# Fresh revision'),
    'guides/tag.md': guide({}, '# List tags\n\n[Revision](api.docs/revisions.md#fresh-revision)') };
  const guides = resolveGuides(input, rows);
  expect(guides).toHaveLength(2);
  expect(guides.find(g => g.id === 'guide.tags').body).toContain('Fresh revision');
  expect(() => resolveGuides({ ...input, [note]: guide({ id: 'note.revisions' }, '# Changed') }, rows))
    .toThrow(/missing anchor/);
  expect(() => resolveGuides(input, rows.map(r => ({ ...r, owner: '__backend' })))).toThrow(/owner|revisions/);
  expect(() => resolveGuides({ ...input, [note]: guide({ id: 'note.revisions', publication: 'internal' }) }, rows)).toThrow();
});

test('rejects cycles, orphans, duplicate or unstable IDs, missing anchors and private links', () => {
  for (const bad of [
    { 'guides/tag.md': guide({ related: ['guide.assign-tag'] }) },
    { 'guides/unused.md': guide({ id: 'guide.unused' }) },
    { 'guides/duplicate.md': guide() },
    { 'guides/tag.md': guide({ id: '../tags' }) },
    { 'guides/tag.md': guide({ audience: 'contributor' }) },
    { 'guides/tag.md': guide({}, '# List tags\n\n[Bad](#missing)') },
    { 'guides/tag.md': guide({}, '# List tags\n\n[Bad](../authoring/style.md)') },
    { 'guides/tag.md': guide({}, '# List tags\n\n[Bad][x]\n\n[x]: ../README.md') },
    { 'guides/tag.md': guide({}, '# List tags\n\n<a href="private">Unsafe</a>') },
    { 'guides/tag.md': guide({}, '# Renamed') },
    { '__docs/reference/api/authoring/style.md': guide() },
  ]) expect(() => resolveGuides({ ...files, ...bad }, rows)).toThrow();
  expect(() => resolveGuides(files, rows.map(r => ({ ...r, publication: { visibility: 'internal' } })))).toThrow();
});

test('reconciles tracked paths with shared registrations, including identity', () => {
  const prefix = '__docs/reference/api/';
  const registry = yaml.load(read('__contracts/api.manifest.yml'));
  const sources = Object.fromEntries(Object.entries(files).map(([name, body]) => [prefix + name, body]));
  registry.guides = [{ id: 'guide.tags', path: prefix + 'guides/tag.md' },
    { id: 'guide.assign-tag', path: prefix + 'guides/assign.md' }];
  const load = (paths = Object.keys(sources)) => registeredGuides(paths,
    path => path === '__contracts/api.manifest.yml' ? yaml.dump(registry) : sources[path], rows);
  expect(load()).toHaveLength(2);
  expect(() => load([])).toThrow();
  expect(() => load([...Object.keys(sources), prefix + 'guides/orphan.md'])).toThrow();
  registry.guides[0].id = 'guide.wrong';
  expect(() => load()).toThrow();
});

test('checks the tracked registry and keeps legacy IAM destinations', () => {
  const patterns = ['*api.contract.yml', '*/api.docs/*.md', '__docs/reference/api/guides/*.md'];
  const paths = execFileSync('git', ['ls-files', '-z', ...patterns], { encoding: 'utf8' }).split('\0');
  const source = registeredRows(paths, read);
  expect(() => registeredGuides(paths, read, source)).toThrow(/requires public review/);
  expect(previewPilot(paths, read, source).guides).toHaveLength(2);
  const iam = read('__docs/reference/iam/api-contracts.md');
  for (const anchor of ['weekly-rewards', 'explorer-role-assumption']) {
    expect(read('__docs/reference/api/README.md')).toContain('api-contracts.md#' + anchor);
    expect(iam.toLowerCase().replaceAll(' ', '-')).toContain('##-' + anchor + '\n');
  }
});

test('validates withheld sources without making a release selection', async () => {
  const { checkWithheldGuides } = await import('./guides.mjs');
  const paths = execFileSync('git', ['ls-files', '-z', '*/api.docs/*.md', '__docs/reference/api/guides/*.md'], { encoding: 'utf8' }).split('\0');
  const hidden = rows.map(r => ({ ...r, publication: undefined, documentation: undefined }));
  expect(checkWithheldGuides(paths, read, hidden)).toBeUndefined();
  const wrong = hidden.map(row => ({ ...row, documentation: { guide: 'guide.misspelled' } }));
  expect(() => checkWithheldGuides(paths, read, wrong)).toThrow(/guide.misspelled/);
  expect(() => checkWithheldGuides(paths, read, hidden.slice(1))).toThrow(/unavailable/);
  expect(() => checkWithheldGuides(paths, p => read(p).replace('#check-a-conflict', '#gone'), hidden)).toThrow(/anchor/);
});
