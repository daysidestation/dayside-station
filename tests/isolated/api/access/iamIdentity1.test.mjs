// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectRuntimeSurfaces } from '#composition/access/surfaceCatalog.mjs';
import { captureRelease } from '#composition/access/releaseInventory.mjs';
import { main } from '../../../../tools/cli/identity-access.cli.mjs';

const build = 'a'.repeat(64);
const mounted = ['http','spa','cli','job','ws','mqtt'].map(channel => ({
  channel, surfaceId: 'sample', operation: 'GET /private-selector',
}));
const registrations = {
  actions: [{ id: 'sample' }], projections: [],
  surfaces: mounted.map(row => ({ ...row, owner: 'team', action: 'sample', kind: 'command', effectTarget: 'sample' })),
};

it('Inventory the release', () => {
  expect(captureRelease({ build, mounted, registrations, opaque: [] }).ready).toBe(true);
  const readers = new Map(mounted.slice(1).map(row => [row.channel, () => ({ mounted: [row], opaque: [] })]));
  readers.set('mqtt', () => { throw new Error('private-reader'); });
  const runtime = inspectRuntimeSurfaces({ mounted: [mounted[0], mounted[0]], registrations, opaque: [] }, readers);
  const report = captureRelease({ build, ...runtime });
  expect([report.ready, report.duplicates.length, report.opaque.length]).toEqual([false, 1, 1]);
  expect(report.missing).toHaveLength(1);
  expect(JSON.stringify(report)).not.toContain('private');
});

it.each(mounted)('blocks unknown and missing $channel owners', row => {
  for (const owner of [undefined, 'unknown']) {
    const surfaces = registrations.surfaces.map(entry => entry.channel === row.channel ? { ...entry, owner } : entry);
    const report = captureRelease({ build, mounted, registrations: { ...registrations, surfaces }, opaque: [] });
    expect(report.ready).toBe(false);
    expect(report.missing).toHaveLength(1);
  }
});

it.each([
  ['unknown caller', 'command', [{ id: 'private-caller' }]],
  ['missing surface kind', undefined, []],
  ['unknown surface kind', 'unsupported', []],
])('blocks a release with %s and redacts operator evidence', async (_case, kind, unknown) => {
  const surfaces = registrations.surfaces.map((row, index) => index ? row : { ...row, kind });
  const dir = mkdtempSync(join(tmpdir(), 'release-'));
  try {
    const key = join(dir, 'key');
    writeFileSync(key, 'synthetic-private-key', { mode: 0o600 });
    const env = { DAYSIDE_OPERATOR_KEY_FILE: key, DAYSIDE_OPERATOR_URL: 'http://127.0.0.1:1234', DAYSIDE_LOGSTORE: 'synthetic' };
    let result;
    const code = await main(['inventory', '--build', build, '--since', 'start', '--until', 'end'], {
      env, output: { write: value => { result = JSON.parse(value); } },
      createInventory: () => ({ report(window) {
        expect(window).toEqual({ since: 'start', until: 'end' });
        return { coverage: { complete: true }, unknown, callers: [] };
      } }),
      fetchImpl: async url => {
        if (url === env.DAYSIDE_OPERATOR_URL + '/authorize-cli') return { ok: true, json: async () => ({ authorized: true }) };
        expect(url).toBe(env.DAYSIDE_OPERATOR_URL + '/surface-inventory');
        return { ok: true, json: async () => ({ mounted, registrations: { ...registrations, surfaces }, opaque: [] }) };
      },
    });
    expect(code).toBe(2);
    expect(result).toMatchObject({ build, ready: false });
    expect(result.missing).toHaveLength(unknown.length ? 0 : 1);
    expect(JSON.stringify(result)).not.toContain('private');
  } finally { rmSync(dir, { recursive: true }); }
});

it('keeps reader failures out of release diagnostics', async () => {
  let error;
  const code = await main(['inventory', '--build', build, '--since', 'start', '--until', 'end'], {
    env: { DAYSIDE_LOGSTORE: 'synthetic' },
    errors: { write: value => { error = value; } },
    createInventory: () => ({ report() { throw new Error('private-reader'); } }),
  });
  expect(code).toBe(1);
  expect(error).not.toContain('private-reader');
});
