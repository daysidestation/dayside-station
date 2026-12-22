import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createStarterLibraryStation } from '#composition/starterLibrary.mjs';
import packs from '../../../../tools/cli/commands/packs.mjs';
import { parseArgv } from '../../../../tools/cli/_argv.mjs';
import { makeGuidedRelease } from '../../../_fixtures/starter-library/guidedPacks.mjs';

let root, server, station, downloads, audited, decision;

async function dscli(line) {
  const parsed = parseArgv(['packs', ...line.split(' ').filter(Boolean)]);
  const out = [], err = [];
  const { exitCode } = await packs.run(parsed, {
    stdout: { write: text => out.push(text) }, stderr: { write: text => err.push(text) },
    fetch: globalThis.fetch, allowWrite: parsed.flags['allow-write'] === true,
    getWriteAuditor: async () => ({ log: async entry => audited.push(entry) }),
  });
  const read = chunks => chunks.length ? JSON.parse(chunks.join('')) : null;
  return { exitCode, out: parsed.help ? out.join('') : read(out), err: read(err) };
}

async function serve(app) {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  vi.stubEnv('DSCLI_BACKEND_URL', 'http://127.0.0.1:' + server.address().port);
}

beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'starter-packs-cli-'));
  const [dataRoot, mediaRoot, policyRoot] = ['data', 'media', 'policy'].map(name => join(root, name));
  for (const dir of [dataRoot, mediaRoot, policyRoot]) await mkdir(dir, { mode: 0o700 });
  downloads = []; audited = []; decision = { allowed: true };
  const { signed, files } = makeGuidedRelease();
  station = createStarterLibraryStation({
    dataRoot, mediaRoot, policyRoot, release: signed, publicKey: signed.publicKey,
    artifactOrigin: 'https://example.invalid/starter/', freeBytes: () => 2 ** 30,
    readerVersions: { fitness: ['1'], piano: ['1'] },
    artifactFetch: async url => {
      const name = new URL(url).pathname.split('/').at(-1);
      downloads.push(name);
      return new Response(files.get(name));
    },
  });
  await station.starterLibraryReady;
  await serve(express().use(express.json())
    .use('/api/v1/admin/starter-library', station.createAdminRouter({ checkAuthority: async () => decision })));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await rm(root, { recursive: true, force: true });
});

it('reviews, installs and turns off a pack on the running station', async () => {
  const listed = await dscli('list');
  expect(listed.out.packs.map(pack => [pack.packId, pack.installed]))
    .toEqual(expect.arrayContaining([['piano-intro', false], ['fitness-foundations', false]]));
  const { out: review } = await dscli('preview piano-intro');
  expect(review).toMatchObject({ canInstall: true, reviewId: expect.any(String) });
  expect(review.credits.length).toBeGreaterThan(0);
  expect(downloads).toEqual([]);

  const installed = await dscli(`install piano-intro --review ${review.reviewId} --allow-write`);
  expect(installed).toMatchObject({ exitCode: 0, out: { status: 'installed' } });
  expect(downloads).toHaveLength(6);
  expect(await station.installedLibrary.resolveItem('intro-to-piano')).toBeTruthy();
  expect((await dscli('status piano-intro')).out).toMatchObject({ activeVersion: '1' });

  expect((await dscli('disable piano-intro --allow-write')).exitCode).toBe(0);
  expect(await station.installedLibrary.resolveItem('intro-to-piano')).toBeFalsy();
  expect(audited.map(entry => [entry.command, entry.action, entry.args.ids]))
    .toEqual([['packs', 'install', ['piano-intro']], ['packs', 'disable', ['piano-intro']]]);
});

it('changes nothing without a named action, the write flag or a matching review', async () => {
  const { out: review } = await dscli('preview piano-intro');
  for (const [line, error] of [
    ['', 'unknown_action'], ['toString', 'unknown_action'], ['disable ../review', 'invalid_pack_id'],
    ['preview', 'invalid_pack_id'], ['install piano-intro --allow-write', 'review_required'],
    [`install piano-intro --review ${review.reviewId}`, 'allow_write_required'],
    ['disable piano-intro', 'allow_write_required'],
  ]) expect(await dscli(line), line).toMatchObject({ exitCode: 2, out: null, err: { error } });
  const other = await dscli(`install fitness-foundations --review ${review.reviewId} --allow-write`);
  expect(other).toMatchObject({ exitCode: 1, out: null });
  expect(downloads).toEqual([]);
  expect(audited).toEqual([]);
});

it('reports a refusal, a station without a library and a station that is down', async () => {
  decision = { allowed: false, status: 403, code: 'OWNER_REQUIRED' };
  expect(await dscli('list')).toMatchObject({ exitCode: 1, err: { error: 'authority_required', status: 403 } });
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  expect(await dscli('list')).toMatchObject({ exitCode: 4, err: { error: 'backend_unreachable' } });
  await serve(express());
  expect(await dscli('list')).toMatchObject({ exitCode: 1, err: { error: 'starter_library_not_configured' } });
});
