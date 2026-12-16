/**
 * What a session of an experience may carry is declared in its manifest's
 * `capabilities`, never inferred from its id. This checks the shape of the ones this
 * build knows; one it does not know is accepted as authored, so a manifest written for
 * a newer build still reads. A reader treats capabilities that fail this as none
 * (and says so); the manifest itself stays loaded.
 *
 * - `history_policy: true | {legacy_setup_field}`
 * - `clue_history: {setup_field}`
 * - `per_participant_presentation: {setup_field, schema, modes}`
 * - `setup_versions: {<setup field>: <positive integer>}`
 */
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
// A session setup field a capability names (the ruleset's own vocabulary).
const SETUP_FIELD = /^[a-z][a-z0-9_]{0,63}$/;
const MODE = /^[a-z][a-z0-9-]{0,31}$/;
const SCHEMA = /^[a-z][a-z0-9-]{0,63}\/v[1-9][0-9]*$/;

export function validExperienceCapabilities(capabilities) {
  if (!record(capabilities)) return false;
  const { history_policy: history, clue_history: clues, per_participant_presentation: presentation, setup_versions: versions } = capabilities;
  if (history !== undefined && history !== true && !(record(history) && SETUP_FIELD.test(String(history.legacy_setup_field ?? '')))) return false;
  if (clues !== undefined && !(record(clues) && SETUP_FIELD.test(String(clues.setup_field ?? '')))) return false;
  if (presentation !== undefined && !(record(presentation)
    && SETUP_FIELD.test(String(presentation.setup_field ?? ''))
    && SCHEMA.test(String(presentation.schema ?? ''))
    && Array.isArray(presentation.modes) && presentation.modes.length > 0
    && presentation.modes.every((mode) => typeof mode === 'string' && MODE.test(mode))
    && new Set(presentation.modes).size === presentation.modes.length)) return false;
  if (versions !== undefined && !(record(versions)
    && Object.entries(versions).every(([field, version]) => SETUP_FIELD.test(field) && Number.isInteger(version) && version >= 1))) return false;
  return true;
}
