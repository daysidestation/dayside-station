import { normalizePlaybackQuality } from '@shared-contracts/media/playbackQuality.mjs';
// frontend/src/modules/Media/externalControl/useUrlCommand.js
// URL deep-link protocol (C8.1, §8): ?play= autoplays, ?queue= appends, plus
// shuffle/shader/volume modifiers. A command runs once and leaves the address,
// so a reload, Back or a shared address never plays it again. Which page an
// address is, is not its business (lib/routes.js), also not in a saved ?view= link.
import { useEffect, useRef } from 'react';
import { savedParamsRemoved } from "../lib/routes.js";
import { PLAYBACK_PARAM_KEYS, playbackParamsRemoved, readPlaybackParams } from "../lib/urlParams.js";
import mediaLog from "../logging/mediaLog.js";
import { mediaPlayContext } from "../lib/mediaPlayContext.js";
import { executeItemAction } from "../actions/itemAction.js";

function parse(search) {
  if (!search) return null;
  const sp = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const play = sp.get('play');
  const queue = sp.get('queue');
  const shuffle = sp.get('shuffle') === '1';
  const shader = sp.get('shader');
  const volumeRaw = sp.get('volume');

  const unknownKeys = [];
  for (const k of new URLSearchParams(savedParamsRemoved(search)).keys()) {
    if (!PLAYBACK_PARAM_KEYS.includes(k)) unknownKeys.push(k);
  }

  // Spec §8: URL volume is a 0..1 float; the snapshot stores 0..100 int.
  let volume;
  if (volumeRaw != null) {
    const n = Number(volumeRaw);
    if (Number.isFinite(n)) {
      volume = n <= 1 ? Math.round(n * 100) : Math.max(0, Math.min(100, Math.round(n)));
    }
  }

  if (!play && !queue && volume == null && shader == null && !shuffle) return null;

  const quality = normalizePlaybackQuality(Object.fromEntries(sp));
  return { play, queue, shuffle, shader, volume, quality, unknownKeys };
}

/**
 * ?play= with shuffle=1 is the Shuffle item action, so the owner decides whether what the
 * link names may be shuffled. A link gives an id alone, so it is asked for as a container;
 * a single item lists nothing and is played as it is, with shuffle on.
 */
async function playShuffled(controller, input) {
  const result = await executeItemAction({ kind: 'shuffle', item: { ...input, itemType: 'container' }, destination: controller })
    .catch((error) => ({ ok: false, code: 'ITEM_ACTION_FAILED', reason: error?.message }));
  if (result?.ok !== false || result.code === 'ITEM_ACTION_CANCELLED') return;
  controller.config.setShuffle(true);
  controller.queue.playNow(input, { clearRest: true });
}

/** Takes the command out of the address. The rest of it, and what the entry remembers, stays. */
function leaveAddress() {
  const { pathname, search, hash } = window.location;
  window.history.replaceState(window.history.state, '', pathname + playbackParamsRemoved(search) + hash);
}

// A phone that turns out to be signed out asks for a sign-in, and the page is loaded again after it
// (PhoneServiceAuth.jsx, OwnerPages.java). The command has left the address by then, so it waits here.
const KEPT_KEY = 'media-app.link-command';
const KEPT_MS = 5 * 60_000;
const isFresh = ({ at }) => Date.now() - at >= 0 && Date.now() - at < KEPT_MS;

function keepForSignIn(command) {
  try { sessionStorage.setItem(KEPT_KEY, JSON.stringify(command)); } catch { /* no storage: the link is followed again by hand */ }
}

/** The query a sign-in interrupted, once; null when there is none, or it waited too long. */
function takeKept() {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEPT_KEY));
    sessionStorage.removeItem(KEPT_KEY);
    return kept && isFresh(kept) ? kept.search : null;
  } catch { return null; }
}

/** @param {{recordLocal?: Function}} outcomes where a command that could not run says so */
export function useUrlCommand(controller, { recordLocal } = {}) {
  const appliedRef = useRef(false);
  const ranRef = useRef(null); // the command of the address, and when it ran

  useEffect(() => {
    const onSignInNeeded = () => {
      const ran = ranRef.current;
      ranRef.current = null;
      if (ran && isFresh(ran)) keepForSignIn(ran);
    };
    window.addEventListener('dayside:phone-sign-in-needed', onSignInNeeded);
    return () => window.removeEventListener('dayside:phone-sign-in-needed', onSignInNeeded);
  }, []);

  useEffect(() => {
    if (appliedRef.current || !controller) return;
    appliedRef.current = true;
    const kept = takeKept();
    const own = Object.keys(readPlaybackParams(window.location.search)).length > 0;
    const search = own || kept === null ? window.location.search : kept;
    let cmd;
    let refused = null;
    try { cmd = parse(search); } catch (error) { refused = error; }
    if (!cmd && !refused) return;
    leaveAddress();
    // An entry the Library has already stood at is a reload or Back to a link from before commands left the address.
    if (own && window.history.state?.mediaNavStack) {
      mediaLog.urlCommandIgnored({ reason: 'already-run' });
      return;
    }
    if (own) ranRef.current = { search, at: Date.now() };
    if (refused) {
      mediaLog.urlCommandIgnored({ reason: 'invalid-quality', error: refused.message });
      const params = new URLSearchParams(search);
      const contentId = params.get('play') ?? params.get('queue');
      if (!contentId) return;
      const kind = params.get('play') ? 'play' : 'add';
      const item = { contentId, title: null };
      // Retry runs it without the quality nobody could read.
      recordLocal?.({ kind, phase: 'failed', item, command: { kind: kind === 'play' ? 'playNow' : 'add', item },
        reason: 'The link asks for a picture quality that does not exist.' });
      return;
    }
    for (const k of cmd.unknownKeys) {
      mediaLog.urlCommandIgnored({ reason: 'unknown-key', key: k });
    }

    if (cmd.shuffle && !cmd.play) controller.config.setShuffle(true);
    if (cmd.shader != null) controller.config.setShader(cmd.shader);
    if (cmd.volume != null) controller.config.setVolume(cmd.volume);

    // A deep link is a play picked by following it (media tech doc, "The
    // item channel"); what it queues is marked `queue` by the queue itself.
    const playContext = mediaPlayContext({ entry: { point: 'link' } });
    // Precedence (§8): play wins; queue appends after the played item.
    let played = null;
    if (cmd.play) {
      const input = { contentId: cmd.play, ...cmd.quality, playContext };
      if (cmd.shuffle) played = playShuffled(controller, input);
      else controller.queue.playNow(input, { clearRest: true });
      mediaLog.urlCommandProcessed({ param: 'play', value: cmd.play });
    }
    if (cmd.queue) {
      const append = () => controller.queue.add({ contentId: cmd.queue, ...cmd.quality, playContext });
      // A shuffled play replaces the queue once its list is read; the append waits for it.
      if (played) played.then(append);
      else append();
      mediaLog.urlCommandProcessed({ param: 'queue', value: cmd.queue });
    }
  }, [controller, recordLocal]);
}

export default useUrlCommand;
