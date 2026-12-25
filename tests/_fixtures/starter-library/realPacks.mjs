import { createHash, generateKeyPairSync } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { packForRelease, rightsNotes } from '../../../tools/scripts/starter-library/staging-set.mjs';
import { REHEARSAL_MARK } from '../../../tools/scripts/starter-library/release-approval.mjs';
import { fixture } from './catalogFixture.mjs';

// A rehearsal of the proposed packs with their real files.
//
// STARTER_LIBRARY_REAL_FILES names a folder that holds packs/<pack id>/<asset path>.
// Unset, the offline tests use their small stand-in packs.
//
// Every review record below is made up by the test so that the installer accepts the
// files. It names no reviewer and grants nothing. Records and keys live only in the
// memory and temporary folder of the test. The proposals in the repository stay pending.
export const realFilesFolder = process.env.STARTER_LIBRARY_REAL_FILES || null;

const rehearsal = REHEARSAL_MARK + ', made by a test. Nobody has reviewed or approved this file.';
const proposals = new URL('../../../__capabilities/starter-library/packs/', import.meta.url);
const proposed = ['films', 'television', 'music', 'artwork', 'books', 'sheet-music', 'school-math', 'piano-intro', 'fitness-foundations'];
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const license = candidate => candidate.releaseLicense;

export function rehearsalRecord(asset, candidate) {
  const type = license(candidate);
  const grant = { allowed: true, conditions: type === 'PUBLIC-DOMAIN' ? [] : ['attribution'] };
  const cc = { 'CC-BY-3.0': 'licenses/by/3.0/', 'CC-BY-4.0': 'licenses/by/4.0/', 'CC0-1.0': 'publicdomain/zero/1.0/' }[type];
  return {
    assetId: asset.id, editionId: asset.editionId, sha256: asset.sha256,
    creator: candidate.creator ?? null, title: null, attributionParties: [], notices: [], previousChanges: [],
    source: candidate.source, sourceUri: candidate.sourceUri ?? null, attribution: candidate.attribution,
    license: type, licenseUrl: cc ? 'https://creativecommons.org/' + cc : null,
    ...(type === 'PUBLIC-DOMAIN' ? { publicDomainBasis: candidate.publicDomainBasis } : {}),
    territories: ['WORLDWIDE'], modified: Boolean(candidate.modified), changes: candidate.modified ? candidate.changes : null,
    modifications: grant, redistribution: grant, recordedUse: grant,
    projectAuthored: Boolean(candidate.projectAuthored), grantEvidence: candidate.projectAuthored ? rehearsal : '',
    reviewer: rehearsal, evidence: [rehearsal], reviewedAt: '2026-12-12',
  };
}

export async function readRealPacks(folder, names = proposed) {
  return Promise.all(names.map(async name => {
    const proposal = JSON.parse(await readFile(new URL(name + '/pack.json', proposals)));
    if (proposal.releaseStatus !== 'pending-rights') throw new Error(name + ' is not a pending proposal');
    const files = new Map();
    const records = [];
    for (const item of proposal.items) {
      for (const asset of item.assets) {
        const body = await readFile(join(folder, 'packs', proposal.id, asset.path));
        if (body.length !== asset.bytes || sha256(body) !== asset.sha256) {
          throw new Error(name + '/' + asset.path + ' is not the proposed file');
        }
        files.set(asset.path, body);
        records.push(rehearsalRecord(asset, rightsNotes(proposal, asset)));
      }
    }
    return { pack: packForRelease(proposal), files, records };
  }));
}

/** What a person should meet in each reader, read from the files themselves. */
export function realExpectations(inputs) {
  const from = category => inputs.find(input => input.pack.category === category);
  const text = (input, path) => input.files.get(path).toString('utf8');
  const json = (input, role) => JSON.parse(text(input, input.pack.items[0].assets.find(asset => asset.role === role).path));
  const [film] = from('movies').pack.items;
  const episode = from('tv').pack.items.find(item => item.alias === 'starter:tv/s01/e02');
  const books = from('books');
  const [book] = books.pack.items;
  const paths = new Map(book.assets.map(asset => [asset.id, asset.path]));
  const piano = from('piano');
  const staff = json(piano, 'score').scores;
  const cues = json(from('fitness'), 'cues').cues;
  return {
    filmTitle: film.metadata.title,
    episodeSearch: episode.metadata.showTitle, heldTitle: episode.metadata.title + ' Held',
    book: {
      alias: book.alias,
      pages: json(books, 'manifest').pages.map(page => ({
        imageId: page.imageId, descriptionId: page.descriptionId, description: text(books, paths.get(page.descriptionId)).trim(),
        transcript: page.transcriptionId && text(books, paths.get(page.transcriptionId)).trim(),
      })),
    },
    artworks: from('artwork').pack.items.map(item => ({ id: item.alias, title: item.metadata.title })),
    scoreId: from('sheet-music').pack.items[0].alias,
    lessonText: json(from('school'), 'lesson').blocks[1].text,
    workout: { title: from('fitness').pack.items[0].metadata.title, stages: cues.map(cue => cue.name) },
    piano: json(piano, 'exercises').units.map(unit => ({ title: unit.title, notes: unit.notes ?? staff[unit.id] })),
  };
}

/** The proposed counting lesson as a signed one-pack release, for the School lesson test. */
export async function realSchoolPack(folder) {
  const [{ pack, files, records }] = await readRealPacks(folder, ['school-math']);
  const release = fixture.signFixture({
    value: { ...fixture.catalog, packs: [pack] }, review: { ...fixture.completeReview, records },
  });
  return { pack, bytes: files, release, reviewKeys: generateKeyPairSync('ed25519') };
}
