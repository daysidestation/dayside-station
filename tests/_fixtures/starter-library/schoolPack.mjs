import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixture as signingFixture } from './catalogFixture.mjs';

const fixtureDir = path.dirname(fileURLToPath(import.meta.url));
const lessonDir = path.join(fixtureDir, 'school-math/lesson');
const assetSpecs = [
  ['school-count-five-catalog-v1', 'school-count-five-catalog-1', 'catalog.json', 'catalog', ['school-count-five-notes-v1', 'school-count-five-question-v1', 'school-count-five-answer-v1', 'school-count-five-unit-v1', 'school-count-five-media-v1'], 'application/json'],
  ['school-count-five-notes-v1', 'school-count-five-notes-1', 'notes.json', 'lesson', [], 'application/json'],
  ['school-count-five-question-v1', 'school-count-five-question-1', 'question.json', 'question', [], 'application/json'],
  ['school-count-five-answer-v1', 'school-count-five-answer-1', 'answer.json', 'answer-key', [], 'application/json'],
  ['school-count-five-unit-v1', 'school-count-five-unit-1', 'unit.json', 'unit', [], 'application/json'],
  ['school-count-five-media-v1', 'school-count-five-media-1', 'count.webm', 'video', [], 'video/webm'],
];

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(',')}]` : value !== null && typeof value === 'object' ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}` : JSON.stringify(value);

export async function createSchoolPackFixture({ denied = null, mutate = null } = {}) {
  const bytes = new Map();
  const assets = [];
  for (const [id, editionId, filename, role, children, mime] of assetSpecs) {
    const file = filename === 'count.webm'
      ? path.join(fixtureDir, '../media/video/school-checkpoint.webm')
      : path.join(lessonDir, filename);
    let body = await fs.readFile(file);
    if (mutate && mime === 'application/json') {
      body = Buffer.from(JSON.stringify(mutate(id, JSON.parse(body))));
    }
    bytes.set(`lesson/${filename}`, body);
    assets.push({ id, editionId, path: `lesson/${filename}`, role, children, mime, bytes: body.length, sha256: sha256(body) });
  }
  const pack = {
    id: 'school-math', version: '1', category: 'school', bytes: [...bytes.values()].reduce((sum, body) => sum + body.length, 0), requires: [],
    items: [{
      id: 'school-count-five', kind: 'lesson', reader: 'school', readerVersion: '1',
      metadata: { title: 'Count a row of five', description: 'Count five counters and check your answer.', duration: 22 }, assets,
    }],
  };
  const review = {
    ...signingFixture.completeReview,
    records: assets.filter(asset => asset.id !== denied).map(asset => ({
      ...signingFixture.completeReview.records[2], assetId: asset.id, editionId: asset.editionId, sha256: asset.sha256,
    })),
  };
  const release = signingFixture.signFixture({ value: { ...signingFixture.catalog, packs: [pack] }, review });
  const reviewKeys = (await import('node:crypto')).generateKeyPairSync('ed25519');
  return { pack, bytes, release, reviewKeys, candidateHashes: new Set(assets.map(asset => asset.sha256)) };
}

export { canonical };
