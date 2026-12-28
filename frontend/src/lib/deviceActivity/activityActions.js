/** The names of the commands an activity takes now, or null when it does not say (an older page, or no permission). */
function own(entry) {
  const targets = (entry?.contexts ?? []).filter(({ schema, payload }) => schema === 'controlTarget' && payload.activityId === entry.id);
  return targets.length ? targets.flatMap(({ payload }) => payload.actions) : null;
}

/**
 * What a remote offers for a screen (device-snapshot.md, "What a remote offers"). `player`: the commands its session
 * takes. A session that is on says so itself, also under a slideshow or behind a score; else what is on says it.
 * `document`: the commands of an open document, which has its own. Null where nothing is said.
 */
export function offeredActions(activities = [], sessionId) {
  const known = activities.filter(({ version }) => version === 1);
  const primary = activities.find(entry => entry.primary);
  const playing = known.find(({ schema, payload }) => schema === 'media.playback' && payload.sessionId === sessionId);
  const documents = known.filter(entry => entry.schema === 'reading.session' && own(entry));
  const open = documents.find(entry => entry === primary) ?? documents[0];
  const onScreen = primary === open && open ? [] : own(primary);
  return { player: playing ? own(playing) : onScreen, document: own(open) };
}
