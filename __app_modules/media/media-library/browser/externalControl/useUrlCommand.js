import { normalizePlaybackQuality, PLAYBACK_QUALITY_KEYS } from '@shared-contracts/media/playbackQuality.mjs';
// frontend/src/modules/Media/externalControl/useUrlCommand.js
// URL deep-link protocol (C8.1, §8): ?play= autoplays, ?queue= appends, plus
// shuffle/shader/volume modifiers. Processing is idempotent across refreshes
// via a persisted dedupe token. Nav params (?view=…) are a separate
// namespace handled by NavProvider — see lib/urlParams.js.
import { useEffect, useRef } from 'react';
import { browserPreference } from "@/lib/browserPreference.js";
import { STORAGE_KEYS } from "../constants.js";
import { PLAYBACK_PARAM_KEYS, NAV_PARAM_KEYS, readPlaybackParams } from "../lib/urlParams.js";
import mediaLog from "../logging/mediaLog.js";
import { mediaPlayContext } from "../lib/mediaPlayContext.js";
import { executeItemAction } from "../actions/itemAction.js";

export const URL_TOKEN_KEY = STORAGE_KEYS.URL_COMMAND_TOKEN;
const lastCommand = browserPreference(URL_TOKEN_KEY, null);

export function clearUrlCommandToken() {
  lastCommand.clear();
}

// The dedupe token covers ONLY the playback namespace. Nav params share the
// URL and change as the user navigates (?play=X → ?play=X&view=fleet), so a
// raw-search token would treat reload-after-navigation as a brand-new
// command and replay ?play, destroying the session (§8 idempotency).
export function tokenFor(search) {
  const p = readPlaybackParams(search);
  // Missing new fields must retain the stored v2 token from older bundles;
  // otherwise a refresh after upgrading would replay an unchanged Play URL.
  const qualityKeys = [...PLAYBACK_QUALITY_KEYS, 'maxVideoResolution'];
  const keys = PLAYBACK_PARAM_KEYS.filter(key => !qualityKeys.includes(key) || p[key] != null);
  return `v2:${keys.map((k) => `${k}=${p[k] ?? ''}`).join('&')}`;
}

function parse(search) {
  if (!search) return null;
  const sp = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const play = sp.get('play');
  const queue = sp.get('queue');
  const shuffle = sp.get('shuffle') === '1';
  const shader = sp.get('shader');
  const volumeRaw = sp.get('volume');

  const unknownKeys = [];
  for (const k of sp.keys()) {
    if (!PLAYBACK_PARAM_KEYS.includes(k) && !NAV_PARAM_KEYS.includes(k)) unknownKeys.push(k);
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

export function useUrlCommand(controller, searchString = typeof window !== 'undefined' ? window.location.search : '') {
  const appliedRef = useRef(false);

  useEffect(() => {
    if (appliedRef.current || !controller) return;
    let cmd;
    try { cmd = parse(searchString); } catch (error) {
      mediaLog.urlCommandIgnored({ reason: 'invalid-quality', error: error.message });
      appliedRef.current = true;
      return;
    }
    if (!cmd) return;

    const token = tokenFor(searchString);
    const last = lastCommand.read();
    if (last === token) {
      mediaLog.urlCommandIgnored({ reason: 'dedupe', token });
      appliedRef.current = true;
      return;
    }

    appliedRef.current = true;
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

    lastCommand.write(token);
  }, [controller, searchString]);
}

export default useUrlCommand;
