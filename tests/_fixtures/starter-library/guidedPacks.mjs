import { createHash } from 'node:crypto';
import { fixture } from './catalogFixture.mjs';

export const guidedRideId = 'starter-bike-easy-ride';
const ridePlanId = 'fitness-easy-ride-plan-v1';
const rideCuesId = 'fitness-easy-ride-cues-v1';

const stages = [
  { slug: 'fixture-start', name: 'Fixture warm-up', instruction: 'Practice a calm start.', seconds: 120 },
  { slug: 'fixture-steady', name: 'Fixture effort', instruction: 'Hold the same comfortable rhythm.', seconds: 300 },
  { slug: 'fixture-finish', name: 'Fixture cooldown', instruction: 'Ease toward a stop.', seconds: 120 },
];
export const guidedCues = {
  schemaVersion: 1,
  cues: stages.map(({ slug, name, instruction }) => ({ slug, name, instruction })),
};
const workout = {
  schemaVersion: 1,
  groups: stages.map(({ slug, seconds }) => ({ rounds: 1, exercises: [{ slug, seconds, sets: 1, restSeconds: 0 }] })),
};

export const lessonNotes = [
  [60], [62, 64], [67, 69, 71], [60, 61, 62], [64, 65, 67],
  [60, 62, 64, 65, 67, 69, 71, 72], [72, 71, 69, 67, 65], [60, 64, 62], [70], [60, 64, 67, 72],
];
const units = lessonNotes.map((notes, index) => ({
  id: 'fixture-' + (index + 1),
  part: ['Synthetic keyboard', 'Synthetic notation', 'Synthetic practice'][Math.floor(index / 4)],
  title: index === 0 ? 'Touch middle C' : index === 4 ? 'Read three staff notes' : 'Fixture exercise ' + (index + 1),
  body: 'Find each synthetic note on the practice keyboard.',
  task: 'Play the requested notes in order.',
  ...([4, 7].includes(index) ? { staff: true } : { notes }),
}));

export const pianoDocuments = {
  lesson: { schemaVersion: 1, title: 'Synthetic piano practice' },
  source: {
    schemaVersion: 1, title: 'Synthetic source lesson', creator: 'Synthetic Media Workshop',
    source: 'https://example.invalid/editions/source-lesson', sourceLicense: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    changes: 'Synthetic adaptation for offline note practice.',
  },
  exercises: { schemaVersion: 1, units },
  score: { schemaVersion: 1, scores: { 'fixture-5': lessonNotes[4], 'fixture-8': lessonNotes[7] } },
  illustration: { schemaVersion: 1, trebleClefPath: 'M 30 64 C 16 44 42 24 30 12 C 19 28 41 49 31 74' },
  audio: { schemaVersion: 1, partials: [[1, 0.1, 0.5], [2, 0.04, 0.25]] },
};

export function makeGuidedRelease({ disconnectedFitness = false, disconnectedPiano = false, omitSource = false,
  wrongSourceEdition = false, includePiano = true, version = '1' } = {}) {
  const files = new Map();
  const asset = (id, role, value, children = [], editionId = id) => {
    const bytes = Buffer.from(JSON.stringify(value));
    const path = id + '.json';
    files.set(path, bytes);
    return {
      id, editionId, path, role, children, mime: 'application/json', bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  };
  const rideAssets = [
    asset(ridePlanId, 'workout', workout, disconnectedFitness ? [] : [rideCuesId]),
    asset(rideCuesId, 'cues', guidedCues),
  ];
  const makePianoAsset = (suffix, role) => asset('piano-intro-' + suffix + '-v1', role, pianoDocuments[role]);
  const nested = [
    ...(!omitSource ? [asset('piano-intro-lesson-v1', 'source', pianoDocuments.source, [],
      wrongSourceEdition ? 'unrelated-source-edition' : 'oercommons-lesson-120741')] : []),
    makePianoAsset('exercises', 'exercises'),
    makePianoAsset('score', 'score'),
    makePianoAsset('illustrations', 'illustration'),
    makePianoAsset('synthesized-audio', 'audio'),
  ];
  const pianoAssets = [
    asset('piano-intro-adapted-lesson-v1', 'lesson', pianoDocuments.lesson,
      disconnectedPiano ? [] : nested.map(entry => entry.id)),
    ...nested,
  ];
  const pack = (id, category, item, assets) => ({
    id, version, category, requires: [], bytes: assets.reduce((sum, row) => sum + row.bytes, 0),
    items: [{ ...item, readerVersion: '1', assets }],
  });
  const packs = [
    pack('fitness-foundations', 'fitness', {
      id: guidedRideId, kind: 'workout', reader: 'fitness', metadata: { title: 'Synthetic easy ride' },
    }, rideAssets),
    ...(includePiano ? [pack('piano-intro', 'piano', {
      id: 'intro-to-piano', kind: 'course', reader: 'piano', metadata: { title: 'Synthetic piano practice' },
    }, pianoAssets)] : []),
  ];
  const signed = fixture.signFixture({
    value: { ...fixture.catalog, packs },
    review: {
      ...fixture.completeReview,
      records: packs.flatMap(pack => pack.items[0].assets.map(asset => ({
        ...fixture.completeReview.records[2],
        assetId: asset.id, editionId: asset.editionId, sha256: asset.sha256,
        attribution: 'Synthetic Media Workshop (' + asset.role + ')',
        source: 'Synthetic ' + asset.role + ' edition',
        sourceUri: 'https://example.invalid/reviewed/' + asset.role,
        attributionParties: ['Synthetic ' + asset.role + ' contributor'],
        notices: ['Synthetic ' + asset.role + ' notice'],
        previousChanges: ['Synthetic ' + asset.role + ' history'],
      }))),
    },
  });
  return { signed, files, packs };
}
