// A list item that opens Party Games may carry `params`, a plain object this
// app owns. One key is read, named by the experience that presents per person
// (its `perParticipantPresentation.itemParam`, experienceRegistry.js):
//   <itemParam>: { id: mode }     a person's presentation; it seeds the lobby's pick
// Players are picked in the lobby (or come seated with a launch), so `autostart`
// and `participants` are no longer read. Malformed values are dropped.

// The ids the server checks a presentation against (gamingSessionSetup.mjs):
// seat ids when seats exist, else participant ids. createSession sends
// participants only as seat members, so with no seats the list is empty.
export function seatedParticipantIds(seats = []) {
  return seats.map(seat => String(seat.id));
}

// Modes keyed by id from the item param the experience declares, keeping only
// string values (the experience's own modes are checked in presentationFor).
export function validPresentationModes(params, presentation) {
  const key = presentation?.itemParam;
  const modes = key ? params?.[key] : null;
  if (!modes || typeof modes !== 'object' || Array.isArray(modes)) return {};
  return Object.fromEntries(Object.entries(modes).filter(([, mode]) => typeof mode === 'string'));
}

// What the lobby starts from: the household's standing mode for each person
// (`per_person.<itemParam>` in the Party Games settings), under whatever the
// launch names. However a game is opened, a person keeps their mode.
export function seededPresentationModes(config, params, presentation) {
  return { ...validPresentationModes(config?.per_person, presentation), ...validPresentationModes(params, presentation) };
}

// The presentation override (the session setup's per-person shape, its schema
// named by the experience's manifest) covering exactly `seatedIds`: each seat's mode when it is
// one of the experience's `modes`, else its default. Every new session of an
// experience that presents per person carries one, so a definition's own
// presentation lists are read only to replay a pinned game.
export function presentationFor(modes, seatedIds, { modes: known = [], default: fallback, schema } = {}) {
  const allowed = new Set(known.map(mode => mode.id));
  const chosen = modes && typeof modes === 'object' ? modes : {};
  return {
    schema,
    by_participant: Object.fromEntries(seatedIds.map(id => [id, allowed.has(chosen[id]) ? chosen[id] : fallback])),
  };
}
