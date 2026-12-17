/**
 * The browser's copy of this screen's Device Mix: one store per page.
 *
 * It holds the server view (master + declared channels, revision, locks,
 * content trims), the app's normalized declaration, the transient fade
 * (sleep timer) and the last change (what the toast shows).
 *
 * Ordering: a view with a lower revision than the one held is ignored, so
 * an echo or a reordered broadcast can never move a level back (Review
 * Focus 3). An equal revision is accepted (a declaration frame). A boot read
 * is `authoritative` and replaces whatever the cache held.
 *
 * Local changes apply optimistically at revision + 1 and are remembered per
 * channel as an absolute value (`pending`) until the server has them.
 */
import { channelGain } from '../../../../shared/contracts/audio-mix/gainResolver.mjs';
import { applyMixValue } from '../../../../shared/contracts/audio-mix/mixCommand.mjs';
import { DEFAULT_STEP } from '../../../../shared/contracts/audio-mix/levels.mjs';

function createMixStore() {
  let view = null;
  let declaration = null;
  let fade = 1;
  let last = null;
  let pending = {};
  const listeners = new Set();

  const emit = () => {
    for (const fn of [...listeners]) {
      try { fn(); } catch { /* a listener never breaks the store */ }
    }
  };

  const declaredChannels = () => {
    const fromView = Object.keys(view?.channels ?? {}).filter((c) => c !== 'master');
    const fromDecl = declaration?.channels ?? [];
    return [...new Set([...fromView, ...fromDecl])];
  };

  return {
    getView: () => view,
    getDeclaration: () => declaration,

    setDeclaration(decl) {
      declaration = decl ?? null;
      emit();
    },

    /**
     * @param {object} next a Device Mix view
     * @param {{authoritative?: boolean, change?: {channel: string|null, origin: string, revision: number}}} [opts]
     * @returns {boolean} whether the view was taken
     */
    setView(next, { authoritative = false, change = null } = {}) {
      if (!next || typeof next !== 'object') return false;
      const rev = Number(next.revision) || 0;
      if (!authoritative && view && rev < (Number(view.revision) || 0)) return false;
      view = next;
      if (change?.channel && next.channels?.[change.channel]) {
        const setting = next.channels[change.channel];
        last = { channel: change.channel, level: setting.level, muted: Boolean(setting.muted), origin: change.origin, revision: rev };
      }
      emit();
      return true;
    },

    applyLocal(value, origin) {
      const current = view ?? { revision: 0, channels: {}, locks: [], step: DEFAULT_STEP };
      const res = applyMixValue(current.channels ?? {}, value, {
        locks: current.locks ?? [],
        declared: declaredChannels(),
        step: current.step ?? DEFAULT_STEP,
      });
      if (!res.ok) return { ok: false, code: res.code };
      const revision = (Number(current.revision) || 0) + 1;
      view = { ...current, revision, channels: { ...(current.channels ?? {}), [res.channel]: res.next } };
      last = { channel: res.channel, ...res.next, previous: res.previous, origin, revision };
      pending = { ...pending, [res.channel]: { ...res.next, origin } };
      emit();
      return { ok: true, appliedAs: { channel: res.channel, ...res.next, revision } };
    },

    getPending: () => pending,

    /** Drop a channel's pending value once the server has it, unless a newer one replaced it. */
    clearPending(channel, entry) {
      if (!pending[channel] || (entry && pending[channel] !== entry)) return;
      const { [channel]: _, ...rest } = pending;
      pending = rest;
    },

    setFade(f) {
      const n = Number(f);
      fade = Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
      emit();
    },
    getFade: () => fade,

    lastChange: () => last,

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

let store = null;

export function getMixStore() {
  if (!store) store = createMixStore();
  return store;
}

export function __resetMixStoreForTests() {
  store = null;
}

/**
 * Master × channel (mute included), no trim, duck or fade. For non-React
 * callers and the screen shim. Unity when no mix is loaded or the channel is
 * not on this screen.
 */
export function getChannelGain(channel) {
  const view = getMixStore().getView();
  const master = channelGain(view, 'master');
  return channel === 'master' ? master : master * channelGain(view, channel);
}
