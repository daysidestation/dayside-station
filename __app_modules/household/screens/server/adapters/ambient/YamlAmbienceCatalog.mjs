import path from 'node:path';
import yaml from 'js-yaml';
import { fileExists, readTextFromPathAsync } from '#system/utils/FileIO.mjs';

const KEY_SET = ['christmas-sacred', 'christmas-secular', 'christmas-mixed', 'july-4th', 'sunday', 'general'];
const SLUG = /^[a-z0-9-]+$/;
const TIERS = ['art', 'active', 'showtime'];
const TOPIC = /^[^+#/]+(?:\/[^+#/]+)*$/;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function validRef(tier, ref) {
  const prefix = tier === 'showtime' ? 'query:' : 'art:';
  return typeof ref === 'string' && ref.startsWith(prefix) && SLUG.test(ref.slice(prefix.length));
}

function validTimezone(value) {
  if (typeof value !== 'string' || !value) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }); return true; } catch { return false; }
}

function validate(raw, warn) {
  if (!isRecord(raw) || raw.version !== 1 || typeof raw.device !== 'string' || !SLUG.test(raw.device)
    || !validTimezone(raw.timeZone) || !isRecord(raw.programs)) {
    throw new Error('Invalid ambience selector header');
  }
  const keys = Object.keys(raw.programs);
  if (keys.length !== KEY_SET.length || KEY_SET.some((key) => !Object.hasOwn(raw.programs, key))) throw new Error('Invalid ambience program keys');
  const programs = {};
  for (const key of KEY_SET) {
    const source = raw.programs[key];
    if (!isRecord(source)) throw new Error(`Invalid ambience row ${key}`);
    const row = {};
    for (const tier of TIERS) {
      if (!Object.hasOwn(source, tier)) continue;
      const ref = source[tier];
      if (!validRef(tier, ref)) {
        throw new Error(`Invalid ${tier} reference in ${key}`);
      }
      row[tier] = ref;
    }
    if (Object.keys(source).some((tier) => !TIERS.includes(tier))) throw new Error(`Unknown ambience tier in ${key}`);
    programs[key] = row;
  }

  const themes = {};
  for (const [id, theme] of Object.entries(isRecord(raw.themes) ? raw.themes : {})) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || !isRecord(theme)
      || typeof theme.label !== 'string' || !theme.label.trim()
      || !TIERS.some(tier => Object.hasOwn(theme, tier))
      || Object.keys(theme).some(key => !['label','reviewProfile',...TIERS].includes(key))
      || TIERS.some(tier => Object.hasOwn(theme, tier) && !validRef(tier, theme[tier]))
      || ((theme.showtime || Object.hasOwn(theme, 'reviewProfile')) && !KEY_SET.includes(theme.reviewProfile))) {
      warn('Invalid ambience theme');
      continue;
    }
    themes[id] = { ...theme, label: theme.label.trim() };
  }
  const label = typeof raw.label === 'string' && raw.label.trim();

  // Peripheral settings are isolated: malformed controller/schedule data does not
  // disable the content selector.
  let controller;
  if (raw.controller !== undefined) {
    const c = raw.controller;
      let validActions = c?.actions === undefined || (isRecord(c.actions) && Object.entries(c.actions).every(([action, meaning]) =>
        /^[a-z0-9_-]+$/i.test(action) && typeof meaning === 'string' && meaning.trim().length > 0));
      if (isRecord(c) && validActions && typeof c.mqtt_topic === 'string' && TOPIC.test(c.mqtt_topic)
      && Number.isSafeInteger(c.arm_ms) && c.arm_ms > 0
      && Number.isSafeInteger(c.settle_ms) && c.settle_ms > 0) {
      controller = { mqtt_topic: c.mqtt_topic, arm_ms: c.arm_ms, settle_ms: c.settle_ms };
      if (c.actions !== undefined) controller.actions = { ...c.actions };
    } else warn('Invalid ambience controller; disabling controller');
  }
  let schedule;
  if (raw.schedule !== undefined) {
    if (isRecord(raw.schedule) && typeof raw.schedule.vacation_entity === 'string'
      && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(raw.schedule.vacation_entity)) schedule = { ...raw.schedule };
    else warn('Invalid ambience schedule; disabling schedule');
  }
  return { version: 1, device: raw.device, timeZone: raw.timeZone, programs, themes, ...(label && { label }), ...(controller && { controller }), ...(schedule && { schedule }) };
}

export class YamlAmbienceCatalog {
  #householdDir;
  #logger;
  #lastWarnedRevision = null;

  constructor({ householdDir, logger = console }) {
    this.#householdDir = householdDir;
    this.#logger = logger;
  }

  async load() {
    const file = path.join(this.#householdDir, 'ambience', 'living-room.yml');
    if (!fileExists(file)) return null;
    let content;
    let warningRaised = false;
    const warnOnce = (message, revision) => {
      if (revision === this.#lastWarnedRevision) { warningRaised = true; return; }
      this.#logger?.warn?.(message);
      this.#lastWarnedRevision = revision;
      warningRaised = true;
    };
    try {
      content = await readTextFromPathAsync(file);
      const raw = yaml.load(content);
      const selector = isRecord(raw) && Object.hasOwn(raw, 'selector') ? raw.selector : raw;
      const result = validate(selector, (message) => warnOnce(message, content));
      if (!warningRaised) this.#lastWarnedRevision = null;
      return result;
    } catch (error) {
      const revision = content ?? `read-error:${error?.message ?? error}`;
      warnOnce('Invalid living-room ambience catalog', revision);
      return null;
    }
  }
}
