/**
 * The coin ceremony's sound: a dedicated <audio> element, the pattern of the
 * fitness ring celebration (`wellness/fitness/browser/player/overlays/
 * ringCelebrationAudio.js`). The file lives on the MEDIA MOUNT, never in the
 * repo: `sound` is a media-relative path (default `school/_ux/coin.mp3`, see
 * `coinCeremonyModel.js`), resolved through `DaysideMediaPath`.
 *
 * Where the mounted audio mix declares the `coin` asset (the fitness app), the
 * cue plays through the mix on this same primed element: the mix sets its
 * loudness and `volume` is ignored. Elsewhere it rides the screen's software
 * master volume (`getEffectiveMaster()`), as the scan ceremony does
 * (`selfService/scanCeremonySound.js`), so the cue follows the screen's
 * volume and a muted panel stays silent. Never throws: the pop-up must not
 * depend on the sound.
 */
import { DaysideMediaPath } from "../api.mjs";
import getLogger from "../logging/Logger.js";
import { getEffectiveMaster } from "../volume/ScreenVolumeContext.js";
import { isAssetDeclared, playCue } from "../../../../__capabilities/audio-mix/browser/public.js";

/** The audio mix asset a coin plays as, where the mounted app declares it. */
const COIN_ASSET = 'coin';
// The default cue (same file as COIN_CEREMONY_DEFAULTS.sound in School's model;
// duplicated so this shared lib does not import an app module).
const DEFAULT_COIN_SOUND = 'school/_ux/coin.mp3';

let audio = null;
let unlocked = false;
let _logger = null;
const logger = () => (_logger ||= getLogger().child({ component: 'coin-cue' }));

function element() {
  if (!audio && typeof Audio !== 'undefined') audio = new Audio();
  return audio;
}

// The volume a cue has unless it is given one. Under the audio mix the coin's own
// level is this one, so another volume is a trim up or down from it.
const DEFAULT_VOLUME = 0.8;

export function playCoinCue({ sound, volume } = {}) {
  if (!sound) return false;
  const given = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : DEFAULT_VOLUME;
  if (given === 0) return false;
  if (isAssetDeclared(COIN_ASSET)) {
    const el = element();
    if (!el) return false;
    try {
      playCue(COIN_ASSET, { src: DaysideMediaPath(`/media/${sound}`), element: el, sourceTrimDb: 20 * Math.log10(given / DEFAULT_VOLUME) });
      logger().info('school.coin_cue.play', { sound, asset: COIN_ASSET, unlocked });
      return true;
    } catch (err) {
      logger().warn('school.coin_cue.threw', { sound, message: err?.message ?? null });
      return false;
    }
  }
  const master = getEffectiveMaster();
  if (!(master > 0)) {
    logger().debug('school.coin_cue.muted', { sound });
    return false;
  }
  const el = element();
  if (!el) return false;
  try {
    el.src = DaysideMediaPath(`/media/${sound}`);
    el.currentTime = 0;
    el.volume = Math.max(0, Math.min(1, given * master));
    el.muted = false;
    const result = el.play();
    if (result?.catch) {
      result.catch((err) => logger().warn('school.coin_cue.rejected', {
        sound, unlocked, name: err?.name ?? null, message: err?.message ?? null,
      }));
    }
    logger().info('school.coin_cue.play', { sound, volume: el.volume, unlocked });
    return true;
  } catch (err) {
    logger().warn('school.coin_cue.threw', { sound, message: err?.message ?? null });
    return false;
  }
}

/**
 * Prime the element from a real gesture so a kiosk WebView lets it play later.
 * play() on a source-less element rejects (NotSupportedError), so the prime
 * loads the real cue (`sound`, default from the model) first, muted.
 * Repeated installs before the first gesture share one set of listeners.
 */
let installed = null;
export function installCoinCueUnlock(
  target = typeof window !== 'undefined' ? window : null,
  { sound = DEFAULT_COIN_SOUND } = {},
) {
  if (!target || unlocked || !sound) return () => {};
  if (installed) return installed.off;
  const events = ['pointerdown', 'touchstart', 'keydown', 'click'];
  let cancelled = false;
  const arm = () => events.forEach((name) => target.addEventListener(name, onGesture, { passive: true }));
  const disarm = () => events.forEach((name) => target.removeEventListener(name, onGesture));
  const off = () => { cancelled = true; disarm(); if (installed?.off === off) installed = null; };
  const release = () => { disarm(); if (installed?.off === off) installed = null; };
  function onGesture() {
    const el = element();
    if (!el) return;
    // A cue on the air already proves the element is unlocked; priming now
    // would reset its source and cut it off.
    if (el.paused === false) { unlocked = true; release(); return; }
    try {
      el.src = DaysideMediaPath(`/media/${sound}`);
      el.muted = true;
      const result = el.play();
      el.pause();
      el.currentTime = 0;
      el.muted = false;
      unlocked = true;
      release();
      if (result?.catch) {
        result.catch((err) => {
          // The prime's own pause() rejects play() with AbortError: the
          // gesture was accepted, so that is success. Only an autoplay
          // refusal (NotAllowedError) re-arms, and never after off(); any
          // other failure (e.g. a missing file) is logged and left alone, so
          // taps do not keep resetting the element.
          if (err?.name === 'AbortError') return;
          logger().warn('school.coin_cue.unlock_rejected', { sound, name: err?.name ?? null, message: err?.message ?? null });
          if (cancelled || err?.name !== 'NotAllowedError') return;
          unlocked = false;
          installed = { off };
          arm();
        });
      }
    } catch (err) {
      logger().warn('school.coin_cue.unlock_threw', { sound, message: err?.message ?? null });
    }
  }
  installed = { off };
  arm();
  return off;
}

export function __resetCoinCueForTest() { audio = null; unlocked = false; _logger = null; installed = null; }
