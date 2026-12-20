import { isContentKey } from "./services/NfcResolver.mjs";

const adminError = (code, message) => Object.assign(new Error(message), { code });

const TARGET_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/i;
const ENTITY_ID = /^[a-z0-9_]+\.[a-z0-9_-]+$/i;
const PLAYBACK = new Set(['play', 'queue', 'play-next']);

function actionText(value, max, code) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f]/.test(value)) {
    throw adminError(code, 'invalid trigger text');
  }
  return value.trim();
}

/** Validate and canonicalize the trigger shapes the dispatcher already supports. */
export function normalizeNfcAction(trigger) {
  const action = trigger?.action;
  if (typeof action !== 'string') throw adminError('BAD_ACTION', 'action is required');
  const out = { action };
  if (PLAYBACK.has(action) || action === 'open' || action === 'clear' || action === 'ambience') {
    if (typeof trigger.target !== 'string' || !TARGET_ID.test(trigger.target)) throw adminError('BAD_TARGET', 'target is required');
    out.target = trigger.target;
  }
  if (action === 'ambience') {
    if (!['silent', 'ambient', 'active'].includes(trigger.level)) throw adminError('BAD_ACTION', 'invalid ambience level');
    out.level = trigger.level;
    if (Object.hasOwn(trigger, 'theme')) {
      if (typeof trigger.theme !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(trigger.theme)) throw adminError('BAD_ACTION', 'invalid ambience theme');
      out.theme = trigger.theme;
    }
    return out;
  }
  if (PLAYBACK.has(action)) {
    const m = /^([a-z][a-z0-9_-]{0,15}):([^\s:][^\s]{0,62})$/i.exec(trigger.contentId ?? '');
    if (!m || !isContentKey(m[1])) throw adminError('BAD_CONTENT', 'contentId is required');
    const raw = m[2];
    out.content = { key: m[1].toLowerCase(), value: /^(0|[1-9][0-9]{0,14})$/.test(raw) ? Number(raw) : raw };
    out.contentId = `${m[1].toLowerCase()}:${raw}`;
    return out;
  }
  if (action === 'scene') {
    const scene = actionText(trigger.scene, 128, 'BAD_ACTION');
    out.scene = scene.includes('.') ? scene : `scene.${scene}`;
    return out;
  }
  if (action === 'ha-service') {
    if (!ENTITY_ID.test(trigger.service ?? '')) throw adminError('BAD_ACTION', 'service must be domain.service');
    if (trigger.entity != null && !ENTITY_ID.test(trigger.entity)) throw adminError('BAD_ACTION', 'entity must be an entity id');
    if (trigger.data != null && (typeof trigger.data !== 'object' || Array.isArray(trigger.data))) throw adminError('BAD_ACTION', 'data must be an object');
    out.service = trigger.service;
    if (trigger.entity) out.entity = trigger.entity;
    if (trigger.data) out.data = trigger.data;
    return out;
  }
  if (action === 'open') {
    out.path = actionText(trigger.path, 500, 'BAD_ACTION');
    if (!out.path.startsWith('/')) throw adminError('BAD_ACTION', 'path must start with /');
    return out;
  }
  if (action === 'clear') {
    return out;
  }
  if (action === 'script') {
    out.endpoint = actionText(trigger.endpoint, 128, 'BAD_ACTION');
    if (trigger.params != null && (typeof trigger.params !== 'object' || Array.isArray(trigger.params))) throw adminError('BAD_ACTION', 'params must be an object');
    if (trigger.params) out.params = trigger.params;
    return out;
  }
  throw adminError('BAD_ACTION', `unsupported action: ${action}`);
}
