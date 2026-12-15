/**
 * People that older Party Games rules named, and how to move them out.
 *
 * Before per-person parameters, a game's `rules.yml` named people directly:
 * `launch: {autostart, participants: [bare user ids]}` seated a fixed roster, and
 * `presentation: {image_participants, reader_participants}` gave some of them a
 * clue mode. Those choices now belong to whoever launches the game (an agenda
 * item's per-person settings, or the lobby's clue-mode picker). The fixed roster
 * (`launch.*`) left the rules first; the presentation lists leave next, once the
 * lobby picks clue modes itself (`legacyPresentationPaths`). These helpers
 * are pure: a data step asks them what a rules document names, what it looks like
 * without its fixed roster, whether an item
 * launches the game, and how to add the clue modes to a stored settings blob
 * without overriding what a planner already chose.
 */
const CONSUMER_ID = 'party-games';
const ACTION_KEYS = Object.freeze(['input', 'open', 'play', 'queue', 'display']);
// Presentation list -> the clue mode it gave each person on it.
const MODE_LISTS = Object.freeze({ image_participants: 'image', reader_participants: 'reader' });
const MODES = Object.freeze(['text', 'reader', 'image']);
const PERSON_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function invalid(field, message = 'Invalid legacy rules people') {
  return Object.assign(new Error(message), { code: 'invalid_document', field });
}

/** `user:<id>` for a bare id, `guest:<id>` for one already spelled as a guest. */
function personRef(value, field) {
  if (!['string', 'number'].includes(typeof value)) throw invalid(field);
  const text = String(value).trim();
  const guest = text.startsWith('guest:');
  const id = guest ? text.slice('guest:'.length) : text;
  if (!PERSON_ID.test(id)) throw invalid(field);
  return `${guest ? 'guest' : 'user'}:${id}`;
}

/**
 * What a rules document says about people: `{perParticipant: {'user:<id>': {clue_mode}},
 * stripped: <the rules without launch.participants / launch.autostart>}`, or null
 * when it names nobody (and carries no fixed-roster launch flag). The presentation
 * lists are read for the clue modes but stay in `stripped` (the lobby reads them),
 * so rules with no `launch.*` are their own stripped form. A malformed people
 * block throws `invalid_document`, so the caller changes nothing.
 */
export function legacyRulesPeople({ definitionId, rules }) {
  if (typeof definitionId !== 'string' || !definitionId) throw invalid('definitionId');
  if (!isRecord(rules)) throw invalid('rules', 'Rules must be an object');
  const { launch, presentation } = rules;
  if (launch !== undefined && !isRecord(launch)) throw invalid('launch');
  if (presentation !== undefined && !isRecord(presentation)) throw invalid('presentation');
  const launchKeys = isRecord(launch) ? ['participants', 'autostart'].filter((key) => Object.hasOwn(launch, key)) : [];
  const listKeys = isRecord(presentation) ? Object.keys(MODE_LISTS).filter((key) => Object.hasOwn(presentation, key)) : [];
  if (!launchKeys.length && !listKeys.length) return null;

  if (launchKeys.includes('participants')) {
    const people = launch.participants;
    if (people !== null && !Array.isArray(people)) throw invalid('launch.participants');
    (people ?? []).forEach((id, index) => personRef(id, `launch.participants.${index}`));
  }
  const perParticipant = {};
  for (const key of listKeys) {
    const list = presentation[key];
    if (list !== null && !Array.isArray(list)) throw invalid(`presentation.${key}`);
    (list ?? []).forEach((id, index) => {
      const ref = personRef(id, `presentation.${key}.${index}`);
      if (Object.hasOwn(perParticipant, ref)) throw invalid(`presentation.${key}.${index}`, 'A person has two clue modes');
      perParticipant[ref] = { clue_mode: MODE_LISTS[key] };
    });
  }

  const stripped = structuredClone(rules);
  if (launchKeys.length) {
    for (const key of launchKeys) delete stripped.launch[key];
    if (!Object.keys(stripped.launch).length) delete stripped.launch;
  }
  return { perParticipant, stripped };
}

/**
 * The key paths of the clue-mode lists a rules document still carries
 * (`[['presentation', 'image_participants'], …]`), so a data step can remove them.
 * Every session now carries its own clue modes (a launch's per-person parameters,
 * or the lobby's picker), and the ruleset reads a definition's lists only to replay
 * a game journaled before that, from its pinned definition. A malformed
 * `presentation` throws `invalid_document`, so the caller changes nothing.
 */
export function legacyPresentationPaths({ definitionId, document }) {
  if (typeof definitionId !== 'string' || !definitionId) throw invalid('definitionId');
  if (!isRecord(document)) throw invalid('rules', 'Rules must be an object');
  const { presentation } = document;
  if (presentation === undefined) return [];
  if (!isRecord(presentation)) throw invalid('presentation');
  return Object.keys(MODE_LISTS).filter((key) => Object.hasOwn(presentation, key)).map((key) => ['presentation', key]);
}

/** Whether an authored item launches Party Games definition `definitionId`. */
export function launchesDefinition(item, definitionId) {
  if (!isRecord(item) || typeof definitionId !== 'string' || !definitionId) return false;
  const target = `app:${CONSUMER_ID}/${definitionId}`;
  return ACTION_KEYS.some((key) => item[key] === target);
}

/**
 * The legacy settings blob (`charades.clue_modes` keyed by the launcher's own
 * participant keys) with each person's clue mode added where it has none yet.
 * Never overrides a value already there; returns an unchanged copy when there is
 * nothing to add.
 */
export function mergeLegacyParameters(settings, perParticipantByKey) {
  if (!isRecord(settings)) throw invalid('settings', 'Settings must be an object');
  if (!isRecord(perParticipantByKey)) throw invalid('perParticipant');
  const copy = structuredClone(settings);
  const additions = Object.entries(perParticipantByKey).filter(([, values]) => values?.clue_mode !== undefined);
  for (const [key, values] of additions) {
    if (!MODES.includes(values.clue_mode)) throw invalid(`perParticipant.${key}.clue_mode`);
  }
  if (!additions.length) return copy;
  if (copy.charades !== undefined && !isRecord(copy.charades)) throw invalid('settings.charades');
  const charades = copy.charades ?? {};
  if (charades.clue_modes !== undefined && !isRecord(charades.clue_modes)) throw invalid('settings.charades.clue_modes');
  const modes = charades.clue_modes ?? {};
  let added = false;
  for (const [key, values] of additions) {
    if (Object.hasOwn(modes, key)) continue;
    Object.defineProperty(modes, key, { value: values.clue_mode, enumerable: true, configurable: true, writable: true });
    added = true;
  }
  if (!added) return structuredClone(settings);
  copy.charades = { ...charades, clue_modes: modes };
  return copy;
}

/**
 * The item-type half a housekeeping step asks about legacy people, in the
 * launcher's generic vocabulary: a definition's document, an item, parameters.
 */
export function createLegacyPeopleItemTypes() {
  return Object.freeze({
    legacyDefinitionPeople: ({ definitionId, document }) => legacyRulesPeople({ definitionId, rules: document }),
    legacyPresentationPaths: ({ definitionId, document }) => legacyPresentationPaths({ definitionId, document }),
    launchesDefinition: (item, definitionId) => launchesDefinition(item, definitionId),
    mergeLegacyParameters: ({ itemType, parameters, perParticipant }) => (
      itemType?.id === CONSUMER_ID ? mergeLegacyParameters(parameters, perParticipant) : structuredClone(parameters)
    ),
  });
}
