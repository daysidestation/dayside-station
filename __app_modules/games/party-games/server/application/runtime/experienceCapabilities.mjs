import { validExperienceCapabilities } from '../../../../../../__capabilities/gaming/portable/manifestCapabilities.mjs';

/**
 * What the party games server does differently for an experience comes only from the
 * experience manifest's `capabilities` (shapes: `validExperienceCapabilities`), never
 * from its name:
 *
 * - `history_policy: true | {legacy_setup_field}`: a session may turn clue history
 *   off (`history_policy: disabled`); the legacy field name is read and written
 *   beside the generic one while old clients still send it.
 * - `clue_history: {setup_field}`: a new session is seeded with the clues already
 *   played (in `setup[setup_field]`), and a finished casual turn is recorded.
 * - `per_participant_presentation: {setup_field, schema, modes}`: a session may
 *   carry one presentation mode per seat, checked against these; a participant
 *   launch fills it.
 * - `setup_versions: {<setup field>: <n>}`: written into every fresh setup, so the
 *   creation journal records the flow contract the session started under.
 *
 * Every manifest declares its capabilities, `{}` for none. One that does not (no key,
 * or null) or whose capabilities are malformed is read as having none, and logs
 * `party-games.capability.missing {experienceId, version, reason}` once per manifest
 * version: it is never refused and never read by its id.
 */
const NONE = Object.freeze({});

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** `capabilitiesOf(manifest)`: the manifest's capabilities, or none (warned once per manifest version). */
export function createExperienceCapabilities({ logger = null } = {}) {
  const reported = new Set();
  return function capabilitiesOf(manifest) {
    const capabilities = manifest?.capabilities;
    if (validExperienceCapabilities(capabilities)) return capabilities;
    const reason = capabilities == null ? 'absent' : 'malformed';
    const experienceId = typeof manifest?.id === 'string' ? manifest.id : null;
    const version = manifest?.version ?? null;
    const key = `${experienceId}@${version}:${reason}`;
    if (!reported.has(key)) {
      reported.add(key);
      logger?.warn?.('party-games.capability.missing', { experienceId, version, reason });
    }
    return NONE;
  };
}

/**
 * For the data step: what a manifest document that declares no capabilities (no key,
 * or null) should declare, `{}`; null when it declares some already (malformed ones
 * are left for their author: the reader warns and treats them as none).
 */
export function declaredExperienceCapabilities({ document }) {
  if (!isRecord(document)) throw Object.assign(new Error('Manifest must be an object'), { code: 'invalid_document', field: 'manifest' });
  return document.capabilities == null ? {} : null;
}

/** The item-type half the agenda's housekeeping asks about game manifests. */
export function createCapabilityItemTypes() {
  return Object.freeze({
    declaredExperienceCapabilities: ({ document }) => declaredExperienceCapabilities({ document }),
  });
}
