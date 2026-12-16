/**
 * Party games' launch parameters: the schema the item type declares and the
 * migration from its version-0 settings document. Pure; shared by the server's
 * item-type descriptor and the planner's parameter editor.
 */
import { PARTICIPANT_SETTINGS_SCHEMA } from './participantSettings.mjs';

const ITEM_TYPE_ID = 'party-games';
export const CLUE_MODES = Object.freeze(['text', 'reader', 'image']);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function fail(code, message) { throw Object.assign(new Error(message), {code}); }

/** The per-person and item parameters a launch carries; nothing else in them is read. */
export const PARAMETER_SCHEMA_VERSION = 1;
export const parameterSchema = Object.freeze({
 item: {autostart: {type: 'boolean', default: true}, default_clue_mode: {type: 'enum', values: [...CLUE_MODES], default: 'text'}},
 // No default of its own: a person with no mode plays the item's default_clue_mode.
 perParticipant: {clue_mode: {type: 'enum', values: [...CLUE_MODES]}},
});

/**
 * Parameters stored before this item type had a schema version (version 0) are the
 * old settings document: `autostart` and `charades.clue_modes` keyed by participant.
 * The caller has already re-keyed them by participant reference.
 */
export function migrateParameters(parameters, from) {
 if (from !== 0) fail('invalid_session_setup', `Cannot migrate parameters from version ${from}`);
 const legacy = isRecord(parameters?.item) ? parameters.item : {};
 const item = typeof legacy.autostart === 'boolean' ? {autostart: legacy.autostart} : {};
 if (CLUE_MODES.includes(legacy.charades?.default_clue_mode)) item.default_clue_mode = legacy.charades.default_clue_mode;
 const modesByKey = isRecord(legacy.charades?.clue_modes) ? legacy.charades.clue_modes : {};
 const perParticipant = Object.fromEntries(Object.entries(modesByKey).map(([key, mode]) => [key, {clue_mode: mode}]));
 return {itemType: ITEM_TYPE_ID, schemaVersion: PARAMETER_SCHEMA_VERSION, item, perParticipant};
}

/**
 * The planner's view of a stored settings document as parameters, keyed as stored
 * (by the planner's people entry ids). Values are kept as written, valid or not,
 * so the planner can flag what a launch would replace.
 */
export function parametersOf(settings) {
 const legacy = isRecord(settings) ? settings : {};
 const item = {};
 if (Object.hasOwn(legacy, 'autostart')) item.autostart = legacy.autostart;
 if (isRecord(legacy.charades) && Object.hasOwn(legacy.charades, 'default_clue_mode')) item.default_clue_mode = legacy.charades.default_clue_mode;
 const modesByKey = isRecord(legacy.charades?.clue_modes) ? legacy.charades.clue_modes : {};
 const perParticipant = Object.fromEntries(Object.entries(modesByKey).map(([key, mode]) => [key, {clue_mode: mode}]));
 return {itemType: ITEM_TYPE_ID, schemaVersion: PARAMETER_SCHEMA_VERSION, item, perParticipant};
}

/**
 * The inverse of `parametersOf`: the stored settings document that says these
 * parameters, written over `settings` (the document they replace, kept for
 * anything else it holds). Per-person values stay keyed as the parameters key
 * them; the caller re-keys them for the planner (remapParticipantKeys). An item
 * value the parameters leave out is left out of the document, so the launch
 * plays the schema's default as it did before. The document always names its
 * schema, as every settings document Party Games writes does.
 */
export function settingsOf({parameters, settings} = {}) {
 const base = isRecord(settings) ? structuredClone(settings) : {};
 base.schema = PARTICIPANT_SETTINGS_SCHEMA;
 const item = isRecord(parameters?.item) ? parameters.item : {};
 if (Object.hasOwn(item, 'autostart')) base.autostart = item.autostart;
 else delete base.autostart;
 const charades = isRecord(base.charades) ? base.charades : {};
 if (Object.hasOwn(item, 'default_clue_mode')) charades.default_clue_mode = item.default_clue_mode;
 else delete charades.default_clue_mode;
 const people = isRecord(parameters?.perParticipant) ? parameters.perParticipant : {};
 charades.clue_modes = Object.fromEntries(Object.entries(people).filter(([, values]) => isRecord(values) && Object.hasOwn(values, 'clue_mode')).map(([key, values]) => [key, values.clue_mode]));
 base.charades = charades;
 return base;
}
