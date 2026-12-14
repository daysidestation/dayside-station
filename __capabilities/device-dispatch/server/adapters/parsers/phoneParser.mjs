/**
 * Parser for triggers/phone.yml: the phone readers and the dial-code list.
 *
 *   readers:
 *     <location>: { target, action, auth_token, listen: { port, prefix, host }, ...defaults }
 *   codes:
 *     '<digits>': { plex: 123, note: ..., ...fields }   # same fields as an NFC tag
 *
 * With `onSkip`, a bad reader or code is reported and dropped on its own.
 *
 * Layer: ADAPTER (1_adapters/trigger/parsers). Pure.
 * @module adapters/trigger/parsers/phoneParser
 */
import { ValidationError } from '#domains/core/errors/ValidationError.mjs';
import { parseWhen } from '../../domain/services/BindingConditions.mjs';
import { parsePhoneDial } from '../../domain/services/PhoneResolver.mjs';
import { assertSafeKey } from "./safeKey.mjs";
import { isolateEntry } from "./sourcesParser.mjs";

const RESERVED = new Set([
  'target', 'action', 'auth_token', 'listen', 'direct_dial', 'dial_plex', 'media_policy', 'overrides', 'parameters',
  'command_base', 'commands', 'volume_presets', 'feedback', 'catalog',
]);
const VOLUME_PRESETS = new Set(['low', 'medium', 'high']);
const FEEDBACK_HOOKS = new Set([
  'off_hook', 'dial_tone', 'digit', 'submitted', 'on_hook', 'loading', 'connecting', 'success', 'failure', 'clear',
]);
const FEEDBACK_TIMINGS = { confirmation_timeout_ms: [1000, 600000], cue_duration_ms: [0, 60000] };
const CATALOG_STYLES = new Set(['featured', 'dense', 'grouped']);
const CATALOG_FIELDS = new Set(['title', 'artist', 'album', 'artwork']);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const invalid = (message, field) => new ValidationError(message, { code: 'INVALID_PHONE_CONFIG', field });

function optionalMap(value, field) {
  if (value === undefined) return {};
  if (!isPlainObject(value)) throw invalid(`${field} must be a map`, field);
  return value;
}

function parseListen(raw, location) {
  if (raw === undefined || raw === null) return null;
  if (!isPlainObject(raw)) throw invalid(`phone reader "${location}": listen must be a map`, location);
  const port = Number(raw.port);
  const prefix = String(raw.prefix ?? '');  // empty: every dialed number is a code
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw invalid(`phone reader "${location}": listen.port must be a port number`, location);
  if (!/^\d*$/.test(prefix)) throw invalid(`phone reader "${location}": listen.prefix must be digits`, location);
  return { port, prefix, host: raw.host ? String(raw.host) : null };
}

function parseDirectDial(reader, location) {
  const source = reader.direct_dial;
  if (source === undefined) return reader.dial_plex === true ? 'plex' : null;
  if (source === false || source === null) return null;
  if (source === 'plex') return source;
  const field = `${location}.direct_dial`;
  throw invalid(`${field} must name a supported source (plex) or be false`, field);
}

function parseCode(code, entry, field) {
  if (!/^\d+$/.test(code)) throw invalid(`dial code "${code}" must be digits`, field);
  if (!isPlainObject(entry)) throw invalid(`dial code "${code}" must be an object`, field);
  for (const key of Object.keys(entry)) assertSafeKey(key, 'code field', field);
  const { when, variants, ...fields } = entry;
  if (when !== undefined) fields.when = parseWhen(when, field);
  if (variants !== undefined) {
    if (!Array.isArray(variants)) throw invalid(`${field}.variants must be a list`, field);
    fields.variants = variants.map((variant, index) => {
      const variantField = `${field}.variants[${index}]`;
      if (!isPlainObject(variant) || !Object.hasOwn(variant, 'when') || Object.hasOwn(variant, 'variants')) {
        throw invalid(`${variantField} must be a map with when and playback fields`, variantField);
      }
      const { when, ...fields } = variant;
      for (const key of Object.keys(fields)) assertSafeKey(key, 'variant field', variantField);
      return { when: parseWhen(when, variantField), fields };
    });
  }
  return fields;
}

function parseParameters(raw, location) {
  if (raw === undefined) return [];
  const field = `${location}.parameters`;
  if (!Array.isArray(raw) || raw.length > 1) throw invalid(`${field} accepts one destination parameter`, field);
  return raw.map((parameter) => {
    if (!isPlainObject(parameter) || parameter.name !== 'destination' || !isPlainObject(parameter.values)) {
      throw invalid(`${field} must declare a destination and its allowed values`, field);
    }
    const values = {};
    for (const [value, target] of Object.entries(parameter.values)) {
      if (!/^\d+$/.test(value) || typeof target !== 'string' || !target.trim()) {
        throw invalid(`${field}: destination selectors require digits and a target ID`, field);
      }
      values[value] = target.trim();
    }
    return { name: 'destination', values };
  });
}

function parseVolumePresets(raw, location) {
  const field = `${location}.volume_presets`;
  const presets = {};
  for (const [preset, level] of Object.entries(optionalMap(raw, field))) {
    if (!VOLUME_PRESETS.has(preset) || !Number.isInteger(level) || level < 0 || level > 100) {
      throw invalid(`${field} accepts low, medium, and high levels from 0 to 100`, field);
    }
    presets[preset] = level;
  }
  return presets;
}

function parseCommand(entry, presets, field) {
  if (!isPlainObject(entry)) throw invalid(`${field} must be a command map`, field);
  const { action, ...options } = entry;
  const optionCount = Object.keys(options).length;
  switch (action) {
    case 'volume':
      if (optionCount === 1 && VOLUME_PRESETS.has(options.preset) && Object.hasOwn(presets, options.preset)) {
        return { action, preset: options.preset };
      }
      break;
    case 'next':
    case 'previous':
      if (optionCount === 0) return { action };
      break;
    case 'seek-forward':
    case 'seek-back':
      if (optionCount === 1 && Number.isSafeInteger(options.seconds) && options.seconds > 0) {
        return { action, seconds: options.seconds };
      }
      break;
  }
  throw invalid(`${field}: unsupported command or invalid command options`, field);
}

function parseCommands(raw, commandBase, presets, location) {
  const field = `${location}.commands`;
  const commands = {};
  for (const [sequence, entry] of Object.entries(optionalMap(raw, field))) {
    if (parsePhoneDial(sequence)?.base !== commandBase) {
      throw invalid(`${field}: command "${sequence}" must use the reserved base ${commandBase}`, field);
    }
    commands[sequence] = parseCommand(entry, presets, `${field}.${sequence}`);
  }
  return commands;
}

function parseFeedback(raw, location) {
  const field = `${location}.feedback`;
  const hooks = optionalMap(raw, field);
  for (const [key, value] of Object.entries(hooks)) {
    if (Object.hasOwn(FEEDBACK_TIMINGS, key)) {
      const [min, max] = FEEDBACK_TIMINGS[key];
      if (Number.isInteger(value) && value >= min && value <= max) continue;
      throw invalid(`${field}.${key} must be an integer from ${min} to ${max}`, field);
    }
    if (!FEEDBACK_HOOKS.has(key) || typeof value !== 'string' || !/^script\.[a-z0-9_]+$/.test(value)) {
      throw invalid(`${field}.${key} must name a supported hook and a Home Assistant script entity`, field);
    }
  }
  return { ...hooks };
}

function parseCatalog(raw, location) {
  if (raw === undefined) return null;
  const field = `${location}.catalog`;
  const catalog = optionalMap(raw, field);
  const ids = new Set();
  const sections = catalog.sections ?? [{ id: 'library', title: 'Listening library', style: 'dense' }];
  const validId = (value) => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(value);
  const validText = (value) => typeof value === 'string' && Boolean(value.trim());
  if (catalog.enabled !== undefined && typeof catalog.enabled !== 'boolean') throw invalid(`${field}.enabled must be a boolean`, field);
  if ((catalog.enabled === true || catalog.sheet_id !== undefined) && !validId(catalog.sheet_id)) {
    throw invalid(`${field}.sheet_id must contain letters, digits, dashes, or underscores`, field);
  }
  if (!Array.isArray(sections) || !sections.length) throw invalid(`${field}.sections must be a nonempty list`, field);
  for (const [name, value] of Object.entries({ title: catalog.title, speaker_label: catalog.speaker_label })) {
    if (value !== undefined && !validText(value)) throw invalid(`${field}.${name} must be nonempty text`, field);
  }
  const destinationLabels = optionalMap(catalog.destination_labels, `${field}.destination_labels`);
  for (const [target, label] of Object.entries(destinationLabels)) {
    assertSafeKey(target, 'catalog destination', field);
    if (!validText(label)) throw invalid(`${field}.destination_labels must contain nonempty labels`, field);
  }
  const parsedSections = sections.map((section, index) => {
    const sectionField = `${field}.sections[${index}]`;
    if (!isPlainObject(section) || !validId(section.id) || section.id === 'guide' || ids.has(section.id) || !CATALOG_STYLES.has(section.style)) {
      throw invalid(`${sectionField} must declare a unique id and featured, dense, or grouped style`, sectionField);
    }
    ids.add(section.id);
    if (section.title !== undefined && !validText(section.title)) throw invalid(`${sectionField}.title must be nonempty text`, sectionField);
    if (section.start_new_page !== undefined && typeof section.start_new_page !== 'boolean') {
      throw invalid(`${sectionField}.start_new_page must be a boolean`, sectionField);
    }
    if (section.group_by !== undefined && !['artist', 'album'].includes(section.group_by)) {
      throw invalid(`${sectionField}.group_by must be artist or album`, sectionField);
    }
    if (section.item_types !== undefined && (!Array.isArray(section.item_types) ||
        !section.item_types.length || !section.item_types.every(validId))) {
      throw invalid(`${sectionField}.item_types must be a nonempty list of item types`, sectionField);
    }
    if (section.expand_album_tracks !== undefined && (typeof section.expand_album_tracks !== 'boolean' ||
        (section.expand_album_tracks && (!Array.isArray(section.include_ids) || !section.include_ids.length)))) {
      throw invalid(`${sectionField}.expand_album_tracks requires an explicit list of album IDs`, sectionField);
    }
    if (section.album_gap_pt !== undefined &&
        (!Number.isFinite(section.album_gap_pt) || section.album_gap_pt < 0 || section.album_gap_pt > 24)) {
      throw invalid(`${sectionField}.album_gap_pt must be from 0 to 24`, sectionField);
    }
    for (const key of ['columns', 'rows']) {
      if (section[key] !== undefined && (!Number.isSafeInteger(section[key]) || section[key] < 1)) {
        throw invalid(`${sectionField}.${key} must be a positive integer`, sectionField);
      }
    }
    for (const key of ['include_ids', 'alias_codes', 'print_labels']) {
      const values = section[key];
      if (values === undefined) continue;
      const validEntry = key === 'print_labels' ? validText : (value) => /^\d+$/.test(String(value));
      if (!Array.isArray(values) || !values.every(validEntry)) throw invalid(`${sectionField}.${key} contains invalid values`, sectionField);
    }
    const show = optionalMap(section.show, `${sectionField}.show`);
    if (Object.entries(show).some(([key, value]) => !CATALOG_FIELDS.has(key) || typeof value !== 'boolean')) {
      throw invalid(`${sectionField}.show accepts boolean title, artist, album, and artwork settings`, sectionField);
    }
    return { ...section, show };
  });
  return { ...catalog, destination_labels: { ...destinationLabels }, sections: parsedSections };
}

export function parsePhone(raw, { onSkip = null } = {}) {
  const out = { locations: {}, codes: {} };
  if (!raw) return out;
  if (!isPlainObject(raw)) throw invalid('phone.yml root must be an object');

  for (const [location, entry] of Object.entries(raw.readers || {})) {
    isolateEntry(onSkip, 'source', location, () => {
      assertSafeKey(location, 'location');
      if (!isPlainObject(entry) || typeof entry.target !== 'string' || !entry.target) {
        throw invalid(`phone reader "${location}" must declare a target device`, location);
      }
      const defaults = {};
      for (const [k, v] of Object.entries(entry)) {
        if (!RESERVED.has(k)) defaults[assertSafeKey(k, 'reader default', location)] = v;
      }
      const overrides = {};
      for (const [code, binding] of Object.entries(optionalMap(entry.overrides, `${location}.overrides`))) {
        overrides[code] = parseCode(code, binding, `${location}.overrides.${code}`);
      }
      const commandBase = entry.command_base === undefined ? (entry.commands === undefined ? null : '0') : entry.command_base;
      if (commandBase !== null && (typeof commandBase !== 'string' || !/^\d+$/.test(commandBase))) {
        throw invalid(`${location}.command_base must be a nonempty string of digits`, location);
      }
      const volumePresets = parseVolumePresets(entry.volume_presets, location);
      out.locations[location] = {
        target: entry.target,
        action: entry.action ?? 'play',
        auth_token: entry.auth_token ?? null,
        direct_dial: parseDirectDial(entry, location),
        media_policy: entry.media_policy == null ? null : optionalMap(entry.media_policy, `${location}.media_policy`),
        listen: parseListen(entry.listen, location),
        overrides,
        parameters: parseParameters(entry.parameters, location),
        command_base: commandBase,
        commands: parseCommands(entry.commands, commandBase, volumePresets, location),
        volume_presets: volumePresets,
        feedback: parseFeedback(entry.feedback, location),
        catalog: parseCatalog(entry.catalog, location),
        defaults,
      };
      return true;
    });
  }

  for (const [code, entry] of Object.entries(raw.codes || {})) {
    isolateEntry(onSkip, 'tag', code, () => {
      out.codes[code] = parseCode(code, entry, code);
      return true;
    });
  }
  return out;
}

export default parsePhone;
