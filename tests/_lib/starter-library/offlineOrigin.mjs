import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, realpath, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createStarterLibraryStation } from '#composition/starterLibrary.mjs';
import { publishToLocalOrigin, readLocalOriginFile } from '../../../tools/scripts/starter-library/build-release.mjs';

const base = 'https://example.invalid/artifacts/';

/** A disk-backed test origin and a separate station. Never connects to the network. */
export async function createOfflineStation({ root, origin, trustRoot, expected }) {
  assert.equal(dirname(await realpath(root)), await realpath(tmpdir()));
  assert.match(basename(root), /^station-offline-readers-[a-zA-Z0-9]+$/);
  assert.equal(await realpath(origin), join(root, 'origin'));
  const dataRoot = join(root, 'data');
  const mediaRoot = join(root, 'media');
  const policyRoot = join(root, 'policies');
  for (const dir of [dataRoot, mediaRoot, policyRoot]) await mkdir(dir, { mode: 0o700 });
  const configService = {
    getDataDir: () => dataRoot, getMediaDir: () => mediaRoot, getPath: () => null,
    getHouseholdPath: (name, id) => join(dataRoot, id ?? 'fixture', name),
    getDefaultHouseholdId: () => 'fixture', getHouseholdAppConfig: () => ({}), getAppConfig: () => ({}),
  };
  const downloads = [];
  const unexpectedRequests = [];
  let online = false;
  let activeVersion;
  const offlineDir = join(root, 'detached-origin');

  async function readArtifact(url, init) {
    if (!online || !url.startsWith(base) || init.method !== 'GET' || init.credentials !== 'omit'
        || init.redirect !== 'error' || init.referrerPolicy !== 'no-referrer'
        || Object.keys(init.headers).some(name => name !== 'Accept')) {
      unexpectedRequests.push('artifact');
      throw new Error('Unexpected artifact request');
    }
    const key = 'artifacts/' + url.slice(base.length);
    const body = await readLocalOriginFile(origin, key);
    downloads.push(key);
    return body ? new Response(body, { headers: { 'Content-Length': String(body.length) } }) : new Response(null, { status: 404 });
  }

  async function restart(version = activeVersion) {
    const runtime = createStarterLibraryStation({
      dataRoot, mediaRoot, releaseDirectory: join(root, 'pin-' + version),
      publicKey: trustRoot.catalogPublicKey, reviewPublicKey: trustRoot.reviewPublicKey,
      policyRoot, freeBytes: () => 2 ** 30,
      artifactOrigin: base, artifactFetch: readArtifact,
      reviewFetch: async () => {
        unexpectedRequests.push('review');
        throw new Error('Unexpected review request');
      },
    });
    assert.equal(await runtime.starterLibraryReady, true);
    return { runtime, configService, dataRoot, mediaRoot, policyRoot, expected };
  }

  async function stage(candidate) {
    if (activeVersion && !online) await rename(offlineDir, origin);
    const release = typeof candidate === 'function' ? await candidate() : candidate;
    const outcome = await publishToLocalOrigin(origin, release, { trustRoot });
    assert.equal(outcome.status, 'promoted', outcome.reason);
    const version = release.catalog.catalogVersion;
    const local = join(root, 'pin-' + version);
    await mkdir(local, { mode: 0o700 });
    for (const name of ['catalog.json', 'catalog.sig', 'review.json']) {
      await copyFile(join(origin, 'releases', String(version), name), join(local, name));
    }
    assert.equal(createHash('sha256').update(await readFile(join(local, 'catalog.json'))).digest('hex'),
      release.manifestDigest);
    activeVersion = version;
    online = true;
    return { ...await restart(), release };
  }

  async function detachAndRestart() {
    assert.equal(online, true);
    online = false;
    await rename(origin, offlineDir);
    return restart();
  }

  return { stage, restart, detachAndRestart, downloads, unexpectedRequests };
}
