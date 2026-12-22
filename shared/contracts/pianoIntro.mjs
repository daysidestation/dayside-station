import { starterPianoIntroAssets } from './starterGuidedReaders.mjs';

/** Public metadata for the optional built-in lesson. No household information. */
export const PIANO_INTRO = Object.freeze({
  id: 'intro-to-piano',
  kind: 'course',
  label: 'Introduction to Piano',
  attribution: 'Evan Roth',
  source: 'https://oercommons.org/courseware/lesson/120741/overview',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  changes: 'Adapted for interactive practice with new exercises, illustrations and synthesized audio.',
  playUrl: '/piano/videos/intro-to-piano',
});

export const PIANO_INTRO_PACK_ID = 'piano-intro';

export function isInstalledPianoIntro(item) {
  if (item?.itemId !== PIANO_INTRO.id || item.packId !== PIANO_INTRO_PACK_ID
    || item.kind !== PIANO_INTRO.kind || item.reader !== 'piano' || item.readerVersion !== '1'
    || !starterPianoIntroAssets(item.assets) || !Array.isArray(item.credits)) return false;
  return item.credits.length === item.assets.length && item.assets.every(asset =>
    item.credits.some(credit => credit?.assetId === asset.id
      && credit.editionId === asset.editionId && credit.sha256 === asset.sha256));
}
