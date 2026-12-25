import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MediaProgress } from '../../../__capabilities/content-catalog/server/progress.mjs';
import { YamlMediaProgressMemory } from '../../../__capabilities/playback/server/adapters/persistence/YamlMediaProgressMemory.mjs';
import request from '../memory-http/request.mjs';
import { syntheticTone } from '../../_fixtures/starter-library/syntheticAudio.mjs';
import { readerApplication } from './readerApplication.mjs';
import { assignLearningUnit, guidedReaders } from './guidedReaders.mjs';

const owner = { authorize: () => true };
const digest = value => createHash('sha256').update(value).digest('hex');
const memoryFor = env => new YamlMediaProgressMemory({ basePath: join(env.dataRoot, 'progress') });
const filmPath = '/api/v1/play/starter/film/first-short';
const tvPath = '/api/v1/play/starter/tv/s01/e01';
const albumPath = '/api/v1/queue/starter/music/first-album?profile=audio-only';

async function preserveOwner(env) {
  const file = join(env.mediaRoot, 'owner.wav');
  const id = 'files:personal-audio';
  await writeFile(file, syntheticTone(440), { flag: 'wx' });
  await memoryFor(env).saveProgress(new MediaProgress({ contentId: id, playhead: 39, duration: 120 }), 'files');
  async function read() {
    // Watching a starter film saves its own place beside this one.
    const progress = (await memoryFor(env).listProgress('files')).filter(entry => !entry.contentId.startsWith('starter:'));
    assert.equal(progress.length, 1);
    assert.equal(progress[0].contentId, id);
    assert.equal(progress[0].playhead, 39);
    assert.equal(progress[0].duration, 120);
    return { file: digest(await readFile(file)), count: progress.length };
  }
  const before = await read();
  return async () => {
    const after = await read();
    assert.deepEqual(after, before);
    return {
      personalFileDigests: { before: [before.file], after: [after.file] },
      progressCounts: { before: before.count, after: after.count },
    };
  };
}

function artifactKeys(packs) {
  return packs.flatMap(pack => pack.items.flatMap(item => item.assets.map(asset =>
    ['artifacts', pack.id, pack.version, asset.path].join('/'))));
}

async function select(runtime, packs) {
  for (const { id, version } of packs) {
    const result = await runtime.starterPacks.installPack(id, version, owner);
    assert.equal(result.status, 'installed', id + ' ' + (result.reason ?? ''));
  }
}

async function discovery(http, text) {
  const query = await http.get('/api/v1/content/query/search')
    .query({ text, source: 'starter' }).expect(200);
  return query.body.items.map(item => item.id);
}

async function inspectHeldProposal(runtime, http, { itemId, eligibleItemId }, expected) {
  const searchIds = await discovery(http, expected.episodeSearch);
  const catalogIds = runtime.starterLibrary.readCatalog().packs.flatMap(pack => pack.items.map(item => item.alias));
  const search = searchIds.includes(itemId);
  const catalog = catalogIds.includes(itemId);
  const eligibleSearch = searchIds.includes(eligibleItemId);
  const eligibleCatalog = catalogIds.includes(eligibleItemId);
  assert.equal(search, false);
  assert.equal(catalog, false);
  assert.equal(eligibleSearch, true);
  assert.equal(eligibleCatalog, true);
  await http.get('/api/v1/play/' + itemId.replace('starter:', 'starter/')).expect(404);
  return { itemId, eligibleItemId, releaseDenial: 'missing_review', search, catalog, eligibleSearch, eligibleCatalog };
}

async function readerRow(env, category, id) {
  const item = await env.runtime.installedLibrary.resolveItem(id);
  assert.ok(item && item.credits.length, 'Missing installed credits for ' + category);
  const credits = item.credits.map(credit => {
    assert.ok(credit.editionId && credit.assetId && credit.attribution && credit.license);
    return { editionId: credit.editionId, assetId: credit.assetId, sha256: credit.sha256 };
  });
  return { category, itemId: item.id, passed: true, credits };
}

const artPath = '/api/v1/art/featured?collection=starter';

async function openArtwork(http) {
  const works = [];
  for (let index = 0; index < 2; index += 1) {
    const { panels: [{ image }], starter } = (await http.get(artPath).expect(200)).body;
    assert.ok(image.startsWith('/api/v1/starter-library/assets/'));
    const credit = starter.credits.find(entry => image.includes(entry.sha256));
    assert.ok(credit?.attribution && credit.license);
    const picture = await http.get(image).expect(200);
    assert.match(picture.headers['cache-control'], /no-store/);
    assert.equal(digest(picture.body), credit.sha256);
    works.push({ id: starter.id, imageUrl: image, imageId: credit.assetId });
  }
  const [first, next] = works;
  assert.notEqual(first.id, next.id);
  return { first, next, imageId: first.imageId };
}

async function openBook(http, expected) {
  const bookPath = '/api/v1/play/' + expected.alias.replace('starter:', 'starter/');
  const play = (await http.get(bookPath).expect(200)).body;
  assert.equal(play.format, 'readable_paged');
  assert.equal(play.totalPages, expected.pages.length);
  const { body: manifest, headers } = await http.get(play.manifestUrl).expect(200);
  assert.match(headers['cache-control'], /no-store/);
  assert.equal(manifest.pages.length, play.totalPages);
  assert.equal(play.thumbnail, manifest.pages[0].url);
  for (const [index, { imageId, description, transcript }] of expected.pages.entries()) {
    const page = manifest.pages[index];
    assert.equal(page.index, index + 1);
    assert.equal(page.description, description);
    assert.equal(page.transcript ?? undefined, transcript);
    const credit = manifest.credits.find(entry => entry.assetId === imageId);
    const image = await http.get(page.url).expect(200);
    assert.match(image.headers['cache-control'], /no-store/);
    assert.equal(digest(image.body), credit.sha256);
  }
  return { ...play, path: bookPath, pages: manifest.pages };
}

async function closedBook(http, book) {
  const denied = async url => (await http.get(url).expect(404)).status;
  return {
    play: await denied(book.path),
    manifest: await denied(book.manifestUrl),
    cover: await denied(book.thumbnail),
    pages: await Promise.all(book.pages.map(page => denied(page.url))),
  };
}

async function openReaders(env, expected) {
  const http = request(readerApplication(env));
  assert.ok((await discovery(http, expected.filmTitle)).includes('starter:film/first-short'));
  const movie = (await http.get(filmPath).expect(200)).body;
  const episode = (await http.get(tvPath).expect(200)).body;
  const album = (await http.get(albumPath).expect(200)).body;
  assert.deepEqual(album.items.map(item => item.id), ['starter:music/track-01', 'starter:music/track-02']);
  const rows = [];
  for (const [category, entry] of [['movies', movie], ['tv', episode], ['music', album.items[0]]]) {
    assert.ok(entry.mediaUrl.startsWith('/api/v1/starter-library/assets/'));
    const res = await http.get(entry.mediaUrl).set('Range', 'bytes=0-15').expect(206);
    assert.match(String(res.headers['content-range']), /^bytes 0-15\//);
    rows.push(await readerRow(env, category, entry.id));
  }
  for (const [category, open] of Object.entries(guidedReaders)) {
    rows.push(await readerRow(env, category, await open(env)));
  }
  const artwork = await openArtwork(http);
  rows.push(await readerRow(env, 'artwork', artwork.first.id));
  const book = await openBook(http, expected.book);
  rows.push(await readerRow(env, 'books', book.id));
  return { rows, movie, episode, artwork, book };
}

async function assertWithdrawn(runtime, http, movies, filmTitle) {
  assert.ok(!(await discovery(http, filmTitle)).includes('starter:film/first-short'));
  assert.equal(await runtime.installedLibrary.resolveItem('starter:film/first-short'), null);
  assert.equal(runtime.starterLibrary.readCatalog().packs.some(pack => pack.id === 'films'), false);
  await http.get(filmPath).expect(404);
  for (const movie of movies) {
    for (const asset of movie.metadata.assets) await http.get(asset.url).expect(404);
  }
  return (await http.get(movies[0].mediaUrl).expect(404)).status;
}

/** Exercise two catalog versions with no household provider or fallback connection. */
export async function verifyInstalledLibrary(catalog, station, { exercise } = {}) {
  const { release, nextRelease, withdraw, heldProposal, expected } = catalog;
  await assert.rejects(heldProposal.build(), { code: 'missing_review' });
  const first = await station.stage(release);
  const unchanged = await preserveOwner(first);
  const mediaPacks = release.catalog.packs.filter(pack => ['movies', 'tv', 'music'].includes(pack.category));
  assert.equal(mediaPacks.length, 3);
  const empty = request(readerApplication(first));
  assert.ok(!(await discovery(empty, expected.filmTitle)).includes('starter:film/first-short'));
  const startupRequests = station.downloads.length + station.unexpectedRequests.length;
  assert.equal(startupRequests, 0);
  const selected = release.catalog.packs.filter(pack =>
    mediaPacks.includes(pack) || ['artwork', 'books'].includes(pack.category) || Object.hasOwn(guidedReaders, pack.category));
  await select(first.runtime, selected);
  assert.deepEqual([...station.downloads].sort(), artifactKeys(selected).sort());
  await assignLearningUnit(first);
  const offline = await station.detachAndRestart();
  const { rows, movie, episode, artwork, book } = await openReaders(offline, expected);
  const held = await inspectHeldProposal(offline.runtime, request(readerApplication(offline)), heldProposal, expected);
  await exercise?.(offline, rows, release);
  const updated = await station.stage(nextRelease);
  const replacements = updated.release.catalog.packs.filter(pack => mediaPacks.some(media => media.id === pack.id));
  await select(updated.runtime, replacements);
  assert.deepEqual([...station.downloads].sort(), artifactKeys([...selected, ...replacements]).sort());
  await unchanged();
  const current = await station.detachAndRestart();
  const { movie: second, episode: updatedEpisode, rows: afterUpdate, artwork: reopened, book: reopenedBook } = await openReaders(current, expected);
  assert.equal(reopened.imageId, artwork.imageId);
  await exercise?.(current, afterUpdate, updated.release);
  // Withdraw a part of each title: its captions, or its picture if it has none.
  const part = ({ metadata: { assets } }) => assets.find(asset => asset.role === 'captions') ?? assets.find(asset => asset.role !== 'video');
  const caption = part(movie);
  const subtitle = part(episode);
  const { sha256 } = rows.find(row => row.category === 'tv').credits.find(credit => credit.assetId === subtitle.id);
  const policy = withdraw([caption.id, artwork.imageId, expected.book.pages[1].descriptionId], [sha256]);
  const accepted = await current.runtime.reviewUpdates.importReviewBundle(policy);
  assert.equal(accepted.accepted, true);
  const updatedHttp = request(readerApplication(current));
  await assertWithdrawn(current.runtime, updatedHttp, [movie, second], expected.filmTitle);
  const currentEpisode = await updatedHttp.get(updatedEpisode.mediaUrl).set('Range', 'bytes=0-15').expect(404);
  for (const asset of updatedEpisode.metadata.assets) await updatedHttp.get(asset.url).expect(404);
  const currentBook = await closedBook(updatedHttp, reopenedBook);
  const currentArtwork = await updatedHttp.get(reopened.first.imageUrl).expect(404);
  const stale = await station.restart(1);
  const staleReview = await stale.runtime.reviewUpdates.importReviewBundle(release.reviewBundle);
  assert.deepEqual(staleReview, { accepted: false, sequence: 3, reason: 'stale_sequence' });
  const http = request(readerApplication(stale));
  assert.ok(!(await discovery(http, expected.episodeSearch)).includes(held.itemId));
  assert.ok(!stale.runtime.starterLibrary.readCatalog().packs.some(pack =>
    pack.items.some(item => item.alias === held.itemId)));
  const withdrawnUrlStatus = await assertWithdrawn(stale.runtime, http, [movie, second], expected.filmTitle);
  const nextEpisode = (await http.get('/api/v1/play/starter/tv/s01/e02').expect(200)).body;
  const withdrawnEpisode = {
    play: (await http.get(tvPath).expect(404)).status,
    current: currentEpisode.status,
    oldPin: (await http.get(episode.mediaUrl).set('Range', 'bytes=0-15').expect(404)).status,
    nextEpisode: (await http.get(nextEpisode.mediaUrl).expect(200)).status,
  };
  for (const asset of episode.metadata.assets) await http.get(asset.url).expect(404);
  const withdrawnBook = { current: currentBook, oldPin: await closedBook(http, book) };
  const withdrawnArtwork = {
    current: currentArtwork.status,
    oldPin: (await http.get(artwork.first.imageUrl).expect(404)).status,
    secondWork: (await http.get(artwork.next.imageUrl).expect(200)).status,
  };
  for (let index = 0; index < 2; index += 1) {
    assert.equal((await http.get(artPath).expect(200)).body.starter.id, artwork.next.id);
  }
  await http.get(albumPath).expect(200);
  for (const open of Object.values(guidedReaders)) await open(stale);
  await stale.runtime.installedLibrary.disablePack('music', owner);
  assert.equal(await stale.runtime.installedLibrary.resolveItem('starter:music/track-01'), null);
  const state = await unchanged();
  assert.equal(station.unexpectedRequests.length, 0);
  return {
    source: 'synthetic',
    scope: catalog.rehearsal
      ? 'Rehearsal with the proposed files under made-up reviews. No release approval or household information.'
      : 'Synthetic local installation. No release approval or household information.',
    manifestDigest: release.manifestDigest, updateManifestDigest: updated.release.manifestDigest,
    readers: rows, afterUpdate, ...state, withdrawnUrlStatus, withdrawnEpisode, withdrawnArtwork, withdrawnBook,
    heldProposal: held, heldTitleVisible: held.search, staleReview,
    startupRequests, verifiedDownloads: station.downloads.length,
    unexpectedNetworkRequests: station.unexpectedRequests.length,
  };
}
