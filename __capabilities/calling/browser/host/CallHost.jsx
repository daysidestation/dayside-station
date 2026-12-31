import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Call, Report } from '../session/CallSession.jsx';
import { SpeechSource } from '../session/useSpeaking.js';
import { Stage } from '../stage/CallStage.jsx';

/** Joins an app to a call that runs beside it, so that neither is mounted again when the other comes or goes. */
const Host = createContext(null);

function createHost() {
  const listeners = new Set();
  let now = { offer: null, call: null, covers: false };
  return {
    read: () => now,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    set(change) { now = { ...now, ...change }; listeners.forEach(listener => listener()); },
  };
}
const nobody = Object.freeze({ offer: null, call: null, covers: false });
const nothing = () => () => {};
const useHost = pick => {
  const host = useContext(Host);
  return useSyncExternalStore(host?.subscribe ?? nothing, () => pick(host?.read() ?? nobody));
};

/** Wraps a page that stays open. The app inside may offer places, and the call beside it uses them. */
export function CallHostProvider({ children }) {
  const [host] = useState(createHost);
  return <Host.Provider value={host}>{children}</Host.Provider>;
}

/**
 * What an app tells the call while it is open.
 *
 * @param {{ app: string, places: { main: boolean, compact: boolean }, canShell: boolean }} offer `places` is where the
 *   app has room now: `compact` for the caller and a small item, `main` for any other item. `canShell`: whether the call may cover the app, which an emergency forbids
 */
export function useCallHost({ app, places: { main = false, compact = false } = {}, canShell = true }) {
  const host = useContext(Host);
  useLayoutEffect(() => { host?.set({ offer: { app, places: { main, compact }, canShell } }); }, [app, canShell, compact, host, main]);
  useEffect(() => () => host?.set({ offer: null }), [host]);
}

/** The call's end: what the app offers now, or null without an app. */
export const useHostOffer = () => useHost(now => now.offer);

/** The call's end gives the app this call, or null while it does not show it, and says whether it covers the app. Mount it inside the session. */
export function LendCall({ value, covers = false }) {
  const host = useContext(Host);
  const call = useContext(Call), report = useContext(Report), stage = useContext(Stage), speech = useContext(SpeechSource);
  const lent = useMemo(() => (value ? { value, call, report, stage, speech } : null), [call, report, speech, stage, value]);
  useLayoutEffect(() => { host?.set({ call: lent, covers }); }, [covers, host, lent]);
  useEffect(() => () => host?.set({ call: null, covers: false }), [host]);
  return null;
}

/** Anything of the call that an app draws, from the ring on. It is there only while the app shows the call. */
export function InCall({ children }) {
  const lent = useHost(now => now.call);
  if (!lent) return null;
  return <Call.Provider value={lent.call}><Report.Provider value={lent.report}><SpeechSource.Provider value={lent.speech}><Stage.Provider value={lent.stage}>
    {typeof children === 'function' ? children(lent.value) : children}
  </Stage.Provider></SpeechSource.Provider></Report.Provider></Call.Provider>;
}

/** Whether the app shows a call now, for an app that makes room for it. */
export const useInCall = () => useHost(now => Boolean(now.call));

/** Whether an answered call lies over the whole app now, so that nothing of the app can be seen. */
export const useCallCovers = () => useHost(now => now.covers);

/**
 * Where the called page shows the call. The caller asks; what the page can do decides.
 *
 * @param {object|null} offer from `useHostOffer`
 * @param {{ way: string, item: object|null, size: string }} stage the station's copy
 * @param {boolean} compact the open item can be shown small
 */
export function wayOf(offer, stage, compact) {
  if (!offer) return 'shell';
  if (!offer.canShell) return 'app';
  const { main, compact: small } = offer.places;
  const fits = !stage.item || stage.size === 'away' || main || compact;
  return stage.way === 'app' && small && fits ? 'app' : 'shell';
}
