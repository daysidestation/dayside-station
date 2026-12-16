/**
 * What the party games server does differently for an experience comes from the
 * experience manifest's `capabilities`, never from its name:
 *
 * - `history_policy: true | {legacy_setup_field}`: a session may turn clue history
 *   off (`history_policy: disabled`); the legacy field name is read and written
 *   beside the generic one while old clients still send it.
 * - `clue_history: {setup_field}`: a new session is seeded with the clues already
 *   played (in `setup[setup_field]`), and a finished casual turn is recorded.
 * - `per_participant_presentation: {setup_field, schema, modes}`: a session may
 *   carry one presentation mode per seat, checked against these.
 * - `setup_versions: {<setup field>: <n>}`: written into every fresh setup, so the
 *   creation journal records the flow contract the session started under.
 *
 * Manifests written before capabilities existed have none (no key, or null). While
 * the transition lasts, such a manifest is read through the table below, by its id,
 * and each use is logged once per manifest as `party-games.capability.name_fallback`;
 * the data step `capabilities-into-game-manifests` writes the same table into the
 * live manifests. The fallback is removed in Phase 11 PR B. This file is the only one in the party
 * games server that names an experience for its capabilities.
 */
const LEGACY = {
  charades: {
    history_policy: { legacy_setup_field: 'charades_history_policy' },
    clue_history: { setup_field: 'charades_history_ids' },
    per_participant_presentation: {
      setup_field: 'charades_presentation',
      schema: 'charades-presentation/v1',
      modes: ['text', 'reader', 'image'],
    },
  },
  jeopardy: {
    setup_versions: { jeopardy_flow_version: 2, jeopardy_input_version: 1 },
  },
};

const deepFreeze = (value) => {
  if (value && typeof value === 'object') {
    for (const entry of Object.values(value)) deepFreeze(entry);
    Object.freeze(value);
  }
  return value;
};

export const LEGACY_EXPERIENCE_CAPABILITIES = deepFreeze(LEGACY);
const NONE = Object.freeze({});

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * `capabilitiesOf(manifest)`: the manifest's own capabilities when it declares any
 * (even `{}`); otherwise the name table's entry for its id (logged once per
 * manifest id and version), or none.
 */
export function createExperienceCapabilities({ logger = null } = {}) {
  const reported = new Set();
  return function capabilitiesOf(manifest) {
    if (isRecord(manifest?.capabilities)) return manifest.capabilities;
    const id = manifest?.id;
    const legacy = typeof id === 'string' && Object.hasOwn(LEGACY_EXPERIENCE_CAPABILITIES, id) ? LEGACY_EXPERIENCE_CAPABILITIES[id] : null;
    if (!legacy) return NONE;
    const key = `${id}@${manifest.version ?? ''}`;
    if (!reported.has(key)) {
      reported.add(key);
      logger?.info?.('party-games.capability.name_fallback', { experienceId: id, version: manifest.version ?? null });
    }
    return legacy;
  };
}

/**
 * For the data step: the capabilities a manifest document that has none should
 * carry (a copy), or null when this item type has none for it.
 */
export function legacyExperienceCapabilities({ document }) {
  if (!isRecord(document)) throw Object.assign(new Error('Manifest must be an object'), { code: 'invalid_document', field: 'manifest' });
  const { id } = document;
  return typeof id === 'string' && Object.hasOwn(LEGACY_EXPERIENCE_CAPABILITIES, id)
    ? structuredClone(LEGACY_EXPERIENCE_CAPABILITIES[id]) : null;
}

/** The item-type half the agenda's housekeeping asks about game manifests. */
export function createLegacyCapabilityItemTypes() {
  return Object.freeze({
    legacyExperienceCapabilities: ({ document }) => legacyExperienceCapabilities({ document }),
  });
}
