/** Small, pure helpers that turn the server's state into words and choices. */

export const STATE_WORDS = {
  sending: 'Sending…', on: 'On', sent: 'Sent', ended: 'Ended', failed: "Didn't work",
};

/** A new id per tap. `randomUUID` is missing when the page is opened over plain http. */
export function newTapId() {
  try {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    return `tap-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
}

/** Today's date here at home, as YYYY-MM-DD. */
export function localToday(now = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function dateWords(date, today = localToday()) {
  if (!date) return '';
  if (date === today) return 'Today';
  const parsed = new Date(`${date}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric',
    ...(date.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
  });
}

/** Seconds as a song length: 3:24. */
export function clockWords(seconds) {
  if (!(seconds > 0)) return '';
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** Seconds as a film length, whole minutes rounded down: 1 h 26 min. */
export function lengthWords(seconds) {
  if (!(seconds > 0)) return '';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return '<1 min';
  const hours = Math.floor(minutes / 60);
  if (!hours) return `${minutes} min`;
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}

/** "Piano", "Piano and Living room". Every room a scene uses, the one with the sound first. */
export function roomsOf(live, scene) {
  return [scene?.room, ...(scene?.rooms ?? []).filter(id => id !== scene.room)].filter(id => live.rooms?.[id]);
}
export const roomWords = (live, ids) => ids.map(id => live.rooms[id].label).join(' and ');
export const sameRooms = (a, b) => a.length === b.length && a.every(id => b.includes(id));

/** Every way this scene can be placed: each room alone and, for a picture, all of them with the sound in one. */
export function placesFor(live, scene) {
  const ids = (scene.roomChoices ?? []).filter(id => live.rooms?.[id]);
  const alone = ids.map(id => ({ rooms: [id], label: live.rooms[id].label, sound: null }));
  if (scene.type !== 'ambient' || ids.length < 2) return alone;
  return [...alone, ...ids.map(id => ({
    rooms: [id, ...ids.filter(other => other !== id)], label: ids.length === 2 ? 'Both rooms' : 'All rooms', sound: `Sound in ${live.rooms[id].label}`,
  }))];
}

export const triggerKey = (sceneId, triggerId) => `${sceneId}/${triggerId}`;
export const sceneKey = sceneId => `scene:${sceneId}`;
export const controlKey = (sceneId, action) => `control:${sceneId}:${action}`;

export const isRunning = now => Boolean(now) && (now.status === 'on' || now.status === 'sent');

/** A resting picture or a look has no Stop: it is what Stop would put up. */
export const canStop = now => isRunning(now) && !['rest', 'look', 'title', 'black', 'background'].includes(now.kind);

/** On its way by the server's own list. Only a tap whose answer got lost can still be on that list after failing. */
const stillGoing = (tap, live, matches) => (!tap || tap.status !== 'failed' || tap.unreachable) && Boolean(live.inFlight?.some(matches));

/** What one trigger's button shows: idle, sending, on, sent or failed. */
export function triggerState({ live, taps, sceneId, triggerId }) {
  const tap = taps[triggerKey(sceneId, triggerId)];
  if (stillGoing(tap, live, item => item.sceneId === sceneId && item.triggerId === triggerId)) return { status: 'sending' };
  if (tap?.status === 'sending' || tap?.status === 'failed') return tap;
  const now = Object.values(live.rooms ?? {}).find(room => room.now?.sceneId === sceneId && room.now?.triggerId === triggerId)?.now;
  if (isRunning(now)) return { status: now.status };
  return tap ?? { status: 'idle' };
}

/** What the button of a scene start shows. */
export function sceneStartState({ live, taps, sceneId }) {
  const tap = taps[sceneKey(sceneId)];
  if (stillGoing(tap, live, item => item.sceneId === sceneId && !item.triggerId)) return { status: 'sending' };
  return tap ?? { status: 'idle' };
}

/** `p0.announce`, `p0.open`, `p0.applause` become one performer with three steps. */
export function performersOf(scene) {
  const groups = new Map();
  for (const trigger of scene.triggers) {
    const [group, step] = trigger.id.split('.');
    if (!groups.has(group)) groups.set(group, { id: group, steps: {}, person: null, piece: '', problems: [] });
    const performer = groups.get(group);
    performer.steps[step] = trigger;
    performer.person ??= trigger.person;
    if (trigger.why && !performer.problems.includes(trigger.why)) performer.problems.push(trigger.why);
  }
  return [...groups.values()].map((performer, index) => {
    const { open, announce, applause } = performer.steps;
    const name = performer.person?.name || `Performer ${index + 1}`;
    const piece = [open, announce, applause].map(step => step?.title).find(title => title && title !== name) ?? '';
    return { ...performer, name, piece, done: Boolean(applause?.doneAt) };
  });
}
