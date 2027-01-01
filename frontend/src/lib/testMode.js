/**
 * Test mode: a page the station's operator opened for a test does not stop at the household's own rules (school first,
 * curfew, the exercise before a match, game time). Nothing a person can press, type or open turns it on: the station
 * sets it inside the page, through the device's operator-only route (`dscli device open … --test`). It ends with the
 * page, or after a quarter of an hour.
 */
import { useSyncExternalStore } from 'react';
import getLogger from './logging/Logger.js';

export const TEST_MODE = '__daysideTestMode';
export const TEST_MODE_EVENT = 'dayside:test-mode';
export const TEST_MODE_MS = 15 * 60_000;

export function isTestMode(now = Date.now()) {
  const until = globalThis[TEST_MODE]?.until;
  return Number.isFinite(until) && now < until && until - now <= TEST_MODE_MS;
}

let told = null;
function say() {
  const until = globalThis[TEST_MODE]?.until;
  if (!isTestMode() || told === until) return;
  told = until;
  getLogger().child({ component: 'test-mode' }).warn('test-mode.on', { until, path: window.location.pathname });
}

function subscribe(tell) {
  let timer;
  const changed = () => {
    clearTimeout(timer);
    say();
    if (isTestMode()) timer = setTimeout(tell, globalThis[TEST_MODE].until - Date.now());
    tell();
  };
  window.addEventListener(TEST_MODE_EVENT, changed);
  if (isTestMode()) changed();
  return () => { clearTimeout(timer); window.removeEventListener(TEST_MODE_EVENT, changed); };
}

export const useTestMode = () => useSyncExternalStore(subscribe, () => isTestMode(), () => false);
