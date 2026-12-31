/** Where the Fitness app opens a show or an episode of its own libraries. */
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import { STARTER_FITNESS_LIBRARY, isShowInScope, itemLibraryId, resolveShowLibraries } from '../portable/contentScope.mjs';

const SHOWS = new Set(['show', 'season']);
const EPISODES = new Set(['episode', 'video']);

/** A workout from the Starter Library is the app's, though its own record names no library. */
const isStarterWorkout = (record) => String(record.id).startsWith(`${STARTER_FITNESS_LIBRARY}/`);

/** Its address in the Fitness app, or null when it is not one of the app's. */
export function fitnessPageOf(record, config) {
  if (!config || !(isStarterWorkout(record) || isShowInScope(record, resolveShowLibraries(config)))) return null;
  const type = record.type ?? record.metadata?.type;
  // The app knows its own source's items without the source's name.
  const own = `${config.content_source || 'plex'}:`;
  const id = encodeURIComponent(String(record.id).startsWith(own) ? String(record.id).slice(own.length) : record.id);
  if (SHOWS.has(type)) return `/fitness/show/${id}`;
  return EPISODES.has(type) ? `/fitness/play/${id}` : null;
}

/** The same, reading the app's settings. Only an item of some library asks for them. */
export async function readFitnessPage(record) {
  const type = record?.type ?? record?.metadata?.type;
  if ((itemLibraryId(record) === null && !isStarterWorkout(record)) || !(SHOWS.has(type) || EPISODES.has(type))) return null;
  return fitnessPageOf(record, await DaysideAPI('api/v1/fitness'));
}
