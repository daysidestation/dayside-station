import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';

/**
 * Asks the server whether this page may start a game now. Outside the household's play hours it may not, except for
 * a parent on a phone or computer of their own. Asked before each start, never of a game that is running.
 *
 * @param {{ system: string, id: string }} game
 * @param {object} apiOptions  names the screen that asks
 * @returns {Promise<{ title: string, detail: string }|null>} null when it may start, else why not, in words
 */
export async function startRefusal({ system, id }, apiOptions) {
  let answer;
  try {
    answer = await DaysideAPI(`api/v1/emulator/games/${encodeURIComponent(system)}/${encodeURIComponent(id)}/start`, {}, 'GET', apiOptions);
  } catch {
    return { retryable: true, title: 'The game did not start', detail: 'The server did not answer. Try again in a moment.' };
  }
  if (answer?.allowed !== false) return null;
  if (answer.opensAgain) return { title: 'Games are closed now', detail: `They open again ${answer.opensAgain}.` };
  return { title: 'Games are closed now', detail: answer.code === 'SCHEDULE_UNREADABLE'
    ? 'The play hours could not be read. Ask a parent to check them.' : 'No time is set for them to open again.' };
}
