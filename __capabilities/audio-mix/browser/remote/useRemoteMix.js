/**
 * `useRemoteMix(deviceId)`: a phone's live view of one screen's sound mix,
 * and the presses that change it (see mixCommands.js). Every surface that
 * watches the same screen shares one store. A null id, or a browser acting
 * as a screen, has no mix: `status` stays `idle` and nothing is fetched.
 *
 * @returns {{ view, advertisement, status, refusal, pending: Record<string, boolean>,
 *   step(channel, dir), setLevel(channel, level), toggleMute(channel), clearRefusal() }}
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { acquireRemoteMix, hasRemoteMix } from './mixCommands.js';

const IDLE = Object.freeze({ view: null, advertisement: null, status: 'idle', refusal: null, pending: Object.freeze({}) });
const noop = () => false;
const IDLE_ACTIONS = Object.freeze({ step: noop, setLevel: noop, toggleMute: noop, clearRefusal: () => {} });
const subscribeNone = () => () => {};

export function useRemoteMix(deviceId) {
  const id = hasRemoteMix(deviceId) ? deviceId : null;
  const [store, setStore] = useState(null);
  useEffect(() => {
    if (!id) { setStore(null); return undefined; }
    const handle = acquireRemoteMix(id);
    setStore(handle.store);
    return () => { handle.release(); setStore(null); };
  }, [id]);

  const state = useSyncExternalStore(
    store ? store.subscribe : subscribeNone,
    store ? store.getState : () => IDLE,
    store ? store.getState : () => IDLE,
  );
  const actions = useMemo(() => (store ? {
    step: store.step, setLevel: store.setLevel, toggleMute: store.toggleMute, clearRefusal: store.clearRefusal,
  } : IDLE_ACTIONS), [store]);
  return useMemo(() => ({ ...(state ?? IDLE), ...actions }), [state, actions]);
}

export default useRemoteMix;
