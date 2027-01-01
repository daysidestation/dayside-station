/** What a check of a screen's pages after a deploy comes to, and its words. Pure. */
import { pushData } from '#domains/notification/push/pushText.mjs';

export const TELL_WAITING_MS = 12 * 60 * 60_000;
const TRIES = 2;
const WORDS = { error: 'it has an error', empty: 'nothing is on it', missing: 'something is missing from it', wide: 'it is wider than the screen', cut: 'text is cut off', overlap: 'text lies over other text', broken: 'it did not open' };

export const newRun = (build, now) => ({ build, startedAt: now, state: 'waiting', reason: null, pages: {}, told: null });

/** One more look at a page. It fails when it is broken twice: once may be a slow moment. */
export function pageAfter(before, { faults, at, path = null }) {
  const tries = (before?.tries ?? 0) + 1;
  return { state: !faults.length ? 'ok' : tries < TRIES ? 'again' : 'failed', tries, at, path, faults };
}

const over = page => ['ok', 'failed', 'none'].includes(page?.state);
export const pagesLeft = (run, pages) => pages.filter(({ id }) => !over(run.pages[id]));

/** The run with its state brought up to what its pages say. */
export function settle(run, pages, reason = null) {
  const left = pagesLeft(run, pages).length > 0;
  return { ...run, reason: left ? reason : null, state: left ? 'waiting' : pages.some(({ id }) => run.pages[id].state === 'failed') ? 'failed' : 'passed' };
}

/** What to tell a phone now: 'failed', 'waiting' or null. Not at night: a broken page keeps until morning. */
export function toTell(run, { now, hour }) {
  if (run.told === run.state || hour < 7 || hour >= 22) return null;
  if (run.state === 'failed') return 'failed';
  return run.state === 'waiting' && now - run.startedAt >= TELL_WAITING_MS ? 'waiting' : null;
}

/** The words may show on a lock screen, so they never hold anything from the page itself. */
export function screenCheckPush({ deviceId, name }, run, pages) {
  const broken = pages.filter(({ id }) => run.pages[id]?.state === 'failed'), [first] = broken;
  const data = pushData({ tag: `screen-checks-${deviceId}`, channel: 'Household alerts',
    ...(first && run.state === 'failed' && { clickAction: `/api/v1/fleet/${deviceId}/screen-checks/${run.build}/${first.id}` }) });
  if (run.state !== 'failed') return { title: `${name} was not checked`, message: `The new version is live, but ${name} could not be checked for 12 hours.`, data };
  const why = WORDS[run.pages[first.id].faults[0]?.kind] ?? 'it is not right';
  return { title: `${name} check failed`, message: `${first.name}: ${why}.${broken.length > 1 ? ` ${broken.length - 1} more failed.` : ''}`, data };
}
