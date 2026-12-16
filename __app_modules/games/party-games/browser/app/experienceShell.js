// Reads party games' own experience manifest (experienceRegistry.js). The
// shell asks these, never an experience's name: reset, history policy, layout
// and per-person presentation are manifest entries (H3), not contract fields.
//
// shell: {
//   layout: 'board' | 'stage',                 board: the experience fills the stage edge to edge
//   bindsOwnBuzzers?: true,                     the experience binds buzzers itself (no shell bind step)
//   forceReset?: {label},                       offer "Force reset" outside a launch; `Reset ${label}?`
//   historyPolicy?: {legacyStateField},         honours a history-disabled route; the session field
//                                               it wrote before the generic `history_policy`
//   perParticipantPresentation?: {label, itemParam, modes: [{id, label}], default, setupField, schema}
//                                               each player picks a presentation in the lobby;
//                                               a list item's `params[itemParam]` seeds the picks
//   audioChannels?: [channel]                   audio channels the experience plays on; the shell
//                                               stops them when a game unmounts
// }
const NO_SHELL = Object.freeze({ layout: 'stage' });

/** The manifest entry for a presenter, else for a game id, else for a definition id's game. */
export function experienceFor(experiences = {}, { presenterId = null, game = null, definitionId = null } = {}) {
  if (presenterId && experiences[presenterId]) return experiences[presenterId];
  const wanted = game || (typeof definitionId === 'string' && definitionId.includes(':') ? definitionId.slice(0, definitionId.indexOf(':')) : null);
  if (!wanted) return null;
  return Object.values(experiences).find((entry) => entry.games?.includes(wanted)) || null;
}

export function shellFor(experiences, lookup) {
  return { ...NO_SHELL, ...experienceFor(experiences, lookup)?.shell };
}

/** The presenter a frozen launch's experience `{id, version}` mounts, or null. */
export function frozenPresenter(experiences = {}, ref) {
  if (!ref?.id || ref.version === undefined) return null;
  const key = `${ref.id}:${ref.version}`;
  return Object.keys(experiences).find((presenterId) => experiences[presenterId].frozenExperiences?.includes(key)) || null;
}

/** A session's history policy: the generic field, else a field an experience wrote before it. */
export function historyPolicyOf(experiences = {}, state) {
  if (state?.history_policy != null) return state.history_policy;
  for (const entry of Object.values(experiences)) {
    const field = entry.shell?.historyPolicy?.legacyStateField;
    if (field && state?.[field] != null) return state[field];
  }
  return undefined;
}

/** Every audio channel an experience declares, once each, in registry order. */
export function declaredAudioChannels(experiences = {}) {
  return [...new Set(Object.values(experiences).flatMap((entry) => entry.shell?.audioChannels || []))];
}
