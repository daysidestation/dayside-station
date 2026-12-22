import { isInstalledPianoIntro, PIANO_INTRO } from '@shared-contracts/pianoIntro.mjs';
import { starterPianoIntroAssets } from '@shared-contracts/starterGuidedReaders.mjs';
import { DaysideAPI } from '../../../../../../../frontend/src/lib/api.mjs';
import { whiteKeys, accidentalKeys } from '../../../../portable/practice/introToPiano.mjs';

const itemPath = 'api/v1/starter-library/items/' + PIANO_INTRO.id;
const assetPath = 'api/v1/starter-library/assets/';
const text = (value, size) => typeof value === 'string' && value.trim().length > 0 && value.length <= size;
const pianoKeys = new Set([...whiteKeys, ...accidentalKeys]);
const staffKeys = new Set(whiteKeys.slice(0, 5));

function supportedUnit(unit) {
  return text(unit?.id, 64) && text(unit.part, 80) && text(unit.title, 120)
    && text(unit.body, 1000) && text(unit.task, 500)
    && Array.isArray(unit.notes) && unit.notes.length > 0 && unit.notes.length <= 32
    && unit.notes.every(note => (unit.staff === true ? staffKeys : pianoKeys).has(note))
    && (unit.staff === undefined || typeof unit.staff === 'boolean')
    && (unit.assessment === undefined || typeof unit.assessment === 'boolean')
    && (unit.fingers === undefined || (Array.isArray(unit.fingers)
      && unit.fingers.length === unit.notes.length
      && unit.fingers.every(finger => Number.isInteger(finger) && finger >= 1 && finger <= 5)));
}

function supportedPartial(partial) {
  if (!Array.isArray(partial) || partial.length !== 3 || !partial.every(Number.isFinite)) return false;
  const [harmonic, gain, decay] = partial;
  return harmonic >= 1 && harmonic <= 8 && gain > 0 && gain <= 0.2 && decay >= 0.05 && decay <= 2;
}

/** The installed course, or null when this station does not have it. */
export async function getInstalledPianoIntro() {
  try {
    const item = await DaysideAPI(itemPath);
    return isInstalledPianoIntro(item) ? item : null;
  } catch (error) {
    if (error?.status !== 404) throw error;
    return null;
  }
}

export function pianoIntroEdition(item) {
  return JSON.stringify([item.id, item.packId, item.version, item.readerVersion, item.metadata,
    item.assets.map(({ id, editionId, sha256, children }) => [id, editionId, sha256, children]), item.credits]);
}

export async function readPianoIntro(item) {
  const assets = starterPianoIntroAssets(item.assets);
  if (!assets || !isInstalledPianoIntro(item)) throw new Error('Piano practice edition unavailable');
  const documents = await Promise.all(Object.entries(assets).map(async ([role, { id, sha256 }]) => {
    if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error('Invalid Piano practice document digest');
    return [role, await DaysideAPI(assetPath + id + '/' + sha256)];
  }));
  const { lesson, source, exercises, score, illustration, audio } = Object.fromEntries(documents);
  const scores = score?.scores;
  const units = Array.isArray(exercises?.units) && scores && typeof scores === 'object' && !Array.isArray(scores)
    ? exercises.units.map(unit => unit?.staff && Object.hasOwn(scores, unit.id)
      ? { ...unit, notes: scores[unit.id] }
      : unit)
    : [];
  const staffIds = units.filter(unit => unit?.staff).map(unit => unit.id);
  if (documents.some(([, document]) => document?.schemaVersion !== 1)
    || !text(source.title, 256) || !text(source.creator, 256) || !text(source.source, 4096)
    || !text(lesson.title, 256) || units.length !== 10 || !units.every(supportedUnit) || new Set(units.map(unit => unit.id)).size !== 10
    || staffIds.length !== Object.keys(scores).length || !staffIds.every(id => Object.hasOwn(scores, id))
    || !text(illustration.trebleClefPath, 1024)
    || !/^[MLCQZmlcqz0-9., \-]+$/.test(illustration.trebleClefPath)
    || !Array.isArray(audio.partials) || audio.partials.length < 1 || audio.partials.length > 4
    || !audio.partials.every(supportedPartial)) throw new Error('Invalid Piano practice content');
  // The resource streams were opened separately. Recheck the edition after
  // their final response to catch a disable, withdrawal or review change.
  const current = await DaysideAPI(itemPath);
  if (!isInstalledPianoIntro(current) || pianoIntroEdition(current) !== pianoIntroEdition(item)) {
    throw Object.assign(new Error('Piano practice edition unavailable'), { status: 404 });
  }
  return {
    title: lesson.title, units, trebleClefPath: illustration.trebleClefPath,
    partials: audio.partials, credits: current.credits,
  };
}
