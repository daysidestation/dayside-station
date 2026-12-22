import { PIANO_INTRO, PIANO_INTRO_PACK_ID } from '../../../../shared/contracts/pianoIntro.mjs';
import {
  STARTER_BIKE_PACK_ID, STARTER_BIKE_RIDE_ID, starterBikeRideAssets, starterPianoIntroAssets,
} from '../../../../shared/contracts/starterGuidedReaders.mjs';

function itemDenial(item, pack, policy) {
  if (item.id === PIANO_INTRO.id) {
    if (policy?.isWithdrawnId(item.id)) return 'withdrawn';
    return pack.id === PIANO_INTRO_PACK_ID && item.kind === PIANO_INTRO.kind
      && item.reader === 'piano' && item.readerVersion === '1'
      && starterPianoIntroAssets(item.assets) ? null : 'pack_unavailable';
  }
  if (item.id === STARTER_BIKE_RIDE_ID) {
    return pack.id === STARTER_BIKE_PACK_ID && item.kind === 'workout'
      && item.reader === 'fitness' && item.readerVersion === '1'
      && starterBikeRideAssets(item.assets) ? null : 'pack_unavailable';
  }
  return null;
}

/** Applies native guide requirements to every asset in the item in the same signed release. */
export function guidedAssetDenials(packs, policy) {
  const denials = new Map();
  for (const pack of packs) {
    for (const item of pack.items) {
      const reason = itemDenial(item, pack, policy);
      if (reason) for (const asset of item.assets) denials.set(asset.id, reason);
    }
  }
  return denials;
}
