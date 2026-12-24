import { useSyncExternalStore } from 'react';
import { browserPreference, subscribeToStorageKey } from '../browserPreference.js';

export const COLOR_SCHEMES = ['dark', 'light', 'auto'];
export const COLOR_SCHEME_KEY = 'ds-color-scheme';

const preference = browserPreference(COLOR_SCHEME_KEY, 'dark', value => (COLOR_SCHEMES.includes(value) ? value : 'dark'));
const listeners = new Set();
const deviceQuery = () => window.matchMedia?.('(prefers-color-scheme: light)');

function subscribe(listener) {
  listeners.add(listener);
  const stop = subscribeToStorageKey(COLOR_SCHEME_KEY, listener); // another tab
  const query = deviceQuery();
  query?.addEventListener?.('change', listener);
  return () => { listeners.delete(listener); stop(); query?.removeEventListener?.('change', listener); };
}

const readScheme = () => {
  const chosen = preference.read();
  return chosen === 'auto' ? (deviceQuery()?.matches ? 'light' : 'dark') : chosen;
};

/** Keep the choice on this browser. Every open app that offers light mode follows at once. */
export function setColorSchemePreference(value) {
  preference.write(value);
  listeners.forEach(listener => listener());
}

/** What the person chose: 'dark' (the default), 'light', or 'auto' to match the device. */
export const useColorSchemePreference = () => useSyncExternalStore(subscribe, preference.read);

/** The scheme that choice means right now: 'dark' or 'light'. */
export const useChosenColorScheme = () => useSyncExternalStore(subscribe, readScheme);
