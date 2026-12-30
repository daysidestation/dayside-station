import { legacySnapshot } from './effectiveSession.mjs';
import {
  isCommandKind,
  isTransportAction,
  isKeepMusicParam,
  isQueueOp,
  isConfigSetting,
  PLAYBACK_RATE_MIN,
  PLAYBACK_RATE_MAX,
  isSystemAction,
  isInputAction,
  isInputDirection,
  isDisplayStay, isDisplayPage, isDisplayRange, isStageAction, STAGE_PERSON_ACTIONS,
  isRepeatMode,
  isFitMode,
  TRANSPORT_INTENTS,
  TRANSPORT_OVERRIDES,
  isPlaybackRate,
} from './commands.mjs';
import { isPictureView } from './picture.mjs';
import { validateReadingParams } from './reading.mjs';
import { validateSessionActionParams, isEndOfQueueMode, END_OF_QUEUE_MODES, ORIGIN_NAME_MAX_LENGTH } from './sessionControls.mjs';
import { validateSessionSnapshot, validatePlayableItem } from './shapes.mjs';
import { validateHandoffParams, validateHandoffResult } from './handoff.mjs';
import { validateMixValue } from '../audio-mix/mixCommand.mjs';
import { DEVICE_STATE_REPLAY_COMPLETE } from './topics.mjs';

const DEVICE_STATE_REASONS = Object.freeze(['change', 'heartbeat', 'initial', 'offline', 'unsure']);
const PLAYBACK_BROADCAST_STATES = Object.freeze([
  'playing', 'paused', 'loading', 'ready', 'buffering', 'stalled', 'stopped', 'idle', 'ended', 'error',
]);

const isStr  = (v) => typeof v === 'string' && v.length > 0;
const isNum  = (v) => typeof v === 'number' && Number.isFinite(v);
const isBool = (v) => typeof v === 'boolean';
const isObj  = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isIntInRange = (v, lo, hi) =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

function result(errors) {
  return { valid: errors.length === 0, errors };
}

function nowIso() {
  return new Date().toISOString();
}

// --- Command envelope ------------------------------------------------------

/**
 * Build a structured command envelope (§6.2).
 * Throws TypeError if `command` is not a recognized kind.
 */
export function buildCommandEnvelope({
  targetDevice,
  targetScreen,
  command,
  params,
  commandId,
  origin,
  ts,
} = {}) {
  if (!isCommandKind(command)) {
    throw new TypeError(
      `buildCommandEnvelope: unknown command kind "${String(command)}"`,
    );
  }
  const env = {
    type: 'command',
    targetDevice,
    command,
    params: params ?? {},
    commandId,
    ts: ts ?? nowIso(),
  };
  if (targetScreen !== undefined) env.targetScreen = targetScreen;
  if (origin !== undefined) env.origin = origin;
  return env;
}

function validateOrigin(origin, errors, prefix = 'origin') {
  if (!origin || typeof origin !== 'object') {
    errors.push(`${prefix}: must be object when present`);
    return;
  }
  if (origin.name !== undefined && (!isStr(origin.name) || origin.name.length > ORIGIN_NAME_MAX_LENGTH)) {
    errors.push(`${prefix}.name: must be a non-empty string of at most ${ORIGIN_NAME_MAX_LENGTH} characters when present`);
  }
  if (origin.kind === 'device') {
    if (!isStr(origin.id)) errors.push(`${prefix}.id: required for device origin`);
  } else if (origin.kind === 'routine') {
    if (!isStr(origin.name)) errors.push(`${prefix}.name: required for routine origin`);
    if (origin.triggerId !== undefined && !isStr(origin.triggerId)) errors.push(`${prefix}.triggerId: must be string when present`);
  } else if (origin.kind === 'share') {
    // A share from a phone: the name (the sharer's) is optional.
    if (origin.device !== undefined && !isStr(origin.device)) errors.push(`${prefix}.device: must be string when present`);
  } else {
    errors.push(`${prefix}.kind: must be device|routine|share`);
  }
}

/**
 * Validate per-kind params for a command envelope.
 * Returns `{ valid, errors }`.
 */
function validateCommandParams(command, params, errors) {
  const p = params ?? {};

  if (command === 'transport') {
    if (!isTransportAction(p.action)) {
      errors.push('params.action: required transport action');
      return;
    }
    if ((p.action === 'seekAbs' || p.action === 'seekRel') && !isNum(p.value)) {
      errors.push(`params.value: required finite number for action "${p.action}"`);
    }
    if (p.action === 'rate' && !isPlaybackRate(p.value)) {
      errors.push(`params.value: required playback rate ${PLAYBACK_RATE_MIN}..${PLAYBACK_RATE_MAX} in 0.05 steps for action "rate"`);
    }
    if (p.intent !== undefined && !TRANSPORT_INTENTS.includes(p.intent)) {
      errors.push(`params.intent: must be one of ${TRANSPORT_INTENTS.join('|')} when present`);
    }
    if (p.keepMusic !== undefined && !isKeepMusicParam(p.keepMusic)) {
      errors.push('params.keepMusic: must be a boolean when present');
    }
    if (p.override !== undefined && (!TRANSPORT_OVERRIDES.includes(p.override) || p.action !== 'play')) {
      errors.push(`params.override: must be one of ${TRANSPORT_OVERRIDES.join('|')} and only on a play`);
    }
    return;
  }

  if (command === 'queue') {
    if (!isQueueOp(p.op)) {
      errors.push('params.op: required queue op');
      return;
    }
    switch (p.op) {
      case 'item-action':
        if (!['playNow', 'shuffle', 'playNext', 'playFirst', 'add', 'remove', 'clear'].includes(p.kind)) errors.push('params.kind: invalid item action');
        if (!['remove', 'clear'].includes(p.kind) && !isStr(p.item?.contentId)) errors.push('params.item.contentId: required');
        if (p.kind === 'remove' && !isStr(p.queueItemId)) errors.push('params.queueItemId: required');
        if (!isNum(p.tappedAt)) errors.push('params.tappedAt: required finite tap timestamp');
        if (!isStr(p.operationId)) errors.push('params.operationId: required');
        if (p.collectionItems !== undefined && (!Array.isArray(p.collectionItems) || !p.collectionItems.length || !p.collectionItems.every(item => isStr(item?.contentId)))) errors.push('params.collectionItems: invalid items');
        if (p.clearRest !== undefined && !isBool(p.clearRest)) errors.push('params.clearRest: optional boolean');
        break;
      case 'undo':
        if (!isStr(p.operationId)) errors.push('params.operationId: required');
        break;
      case 'play-now':
      case 'play-next':
      case 'add-up-next':
      case 'add':
        if (!isStr(p.contentId)) {
          errors.push(`params.contentId: required non-empty string for op "${p.op}"`);
        }
        break;
      case 'remove':
      case 'jump':
        if (!isStr(p.queueItemId)) {
          errors.push(`params.queueItemId: required non-empty string for op "${p.op}"`);
        }
        break;
      case 'reorder': {
        const hasFromTo = isStr(p.from) && isStr(p.to);
        const hasItems = Array.isArray(p.items) && p.items.length > 0
          && p.items.every((x) => isStr(x));
        if (!hasFromTo && !hasItems) {
          errors.push(
            'params: reorder requires either (from + to non-empty strings) '
            + 'or a non-empty items array of strings',
          );
        }
        break;
      }
      case 'clear':
        // No additional params required.
        break;
      default:
        // Unreachable thanks to isQueueOp check above.
        errors.push(`params.op: unhandled op "${String(p.op)}"`);
    }
    return;
  }

  if (command === 'config') {
    if (!isConfigSetting(p.setting)) {
      errors.push('params.setting: required config setting');
      return;
    }
    switch (p.setting) {
      case 'shuffle':
        if (!isBool(p.value)) errors.push('params.value: shuffle requires boolean');
        break;
      case 'repeat':
        if (!isRepeatMode(p.value)) errors.push('params.value: repeat requires enum (off|one|all)');
        break;
      case 'shader':
        if (p.value !== null && !isStr(p.value)) {
          errors.push('params.value: shader requires string or null');
        }
        break;
      case 'fit':
        if (!isFitMode(p.value)) errors.push('params.value: fit requires enum (fit|zoom|fill)');
        break;
      case 'picture':
        if (!isPictureView(p.value)) errors.push('params.value: picture requires { zoom: 1..4, x: 0..1, y: 0..1 }');
        break;
      case 'fullscreen':
        if (!isBool(p.value)) errors.push('params.value: fullscreen requires boolean');
        break;
      case 'volume':
        if (!isIntInRange(p.value, 0, 100)) {
          errors.push('params.value: volume requires integer 0..100');
        }
        break;
      case 'mix':
        errors.push(...validateMixValue(p.value).map((e) => `params.value: ${e}`));
        break;
      case 'playbackRate':
        if (typeof p.value !== 'number' || !Number.isFinite(p.value)
          || p.value < PLAYBACK_RATE_MIN || p.value > PLAYBACK_RATE_MAX) {
          errors.push(`params.value: playbackRate requires a number ${PLAYBACK_RATE_MIN}..${PLAYBACK_RATE_MAX}`);
        }
        break;
      case 'addOnly':
      case 'stopAfterCurrent':
        if (!isBool(p.value)) errors.push(`params.value: ${p.setting} requires boolean`);
        break;
      case 'endOfQueue':
        if (!isEndOfQueueMode(p.value)) errors.push(`params.value: endOfQueue requires enum (${END_OF_QUEUE_MODES.join('|')})`);
        break;
      default:
        errors.push(`params.setting: unhandled setting "${String(p.setting)}"`);
    }
    return;
  }

  if (command === 'adopt-snapshot') {
    if (!p.snapshot || typeof p.snapshot !== 'object') {
      errors.push('params.snapshot: required object');
    } else {
      const r = validateSessionSnapshot(p.snapshot);
      if (!r.valid) {
        errors.push(`params.snapshot: ${r.errors.join('; ')}`);
      }
    }
    if (p.autoplay !== undefined && !isBool(p.autoplay)) {
      errors.push('params.autoplay: optional boolean');
    }
    return;
  }

  if (command === 'display') {
    if (!isStr(p.contentId)) {
      errors.push('params.contentId: required non-empty string');
    }
    if (p.stay !== undefined && !isDisplayStay(p.stay)) errors.push('params.stay: must be "show" or "under" when present');
    if (p.silent !== undefined && !isBool(p.silent)) errors.push('params.silent: must be a boolean when present');
    if (p.page !== undefined && !isDisplayPage(p.page)) errors.push('params.page: must be a positive integer when present');
    if (p.range !== undefined && !isDisplayRange(p.range)) errors.push('params.range: must be two positive integers, first not above last, when present');
    return;
  }

  if (command === 'handoff') {
    const checked = validateHandoffParams(p);
    if (!checked.valid) errors.push(...checked.errors.map((error) => `params.${error}`));
    return;
  }

  if (command === 'session') {
    const checked = validateSessionActionParams(p);
    if (!checked.valid) errors.push(...checked.errors.map((error) => `params.${error}`));
    return;
  }

  if (command === 'reading') {
    const checked = validateReadingParams(p);
    if (!checked.valid) errors.push(...checked.errors.map((error) => `params.${error}`));
    return;
  }

  if (command === 'activity') {
    for (const name of ['activityId', 'action']) {
      if (typeof p[name] !== 'string' || !p[name].trim()) errors.push(`params.${name}: required non-empty string`);
    }
    return;
  }

  if (command === 'system') {
    if (!isSystemAction(p.action)) {
      errors.push('params.action: required system action');
    }
    return;
  }

  if (command === 'input') {
    if (!isInputAction(p.action)) {
      errors.push('params.action: required input action (navigate, select, escape, home)');
      return;
    }
    if (p.action === 'navigate' && !isInputDirection(p.direction)) {
      errors.push('params.direction: required for navigate (up, down, left, right)');
    }
    if (p.action !== 'navigate' && p.direction !== undefined) {
      errors.push('params.direction: only navigate takes a direction');
    }
    return;
  }

  if (command === 'stage') {
    if (!isStageAction(p.action)) {
      errors.push('params.action: required stage action (rest, picture, black, end, up-next, applause, score, karaoke)');
      return;
    }
    if (STAGE_PERSON_ACTIONS.includes(p.action) && !isStr(p.userId)) errors.push(`params.userId: required for action "${p.action}"`);
    if ((p.action === 'score' || p.action === 'karaoke') && !isStr(p.contentId)) {
      errors.push(`params.contentId: required for action "${p.action}"`);
    }
    if (p.action === 'picture' && !isStr(p.image)) errors.push('params.image: required for action "picture"');
    // Only a picture this station serves, never an address elsewhere.
    if (p.image !== undefined && !(isStr(p.image) && /^\/(?!\/)/.test(p.image))) errors.push('params.image: must be a path on this station');
    if (p.music !== undefined && !(isObj(p.music) && isStr(p.music.queue))) errors.push('params.music: must name a queue when present');
    if (p.play !== undefined && p.play !== 'perform') errors.push('params.play: must be "perform" when present');
    for (const key of ['title', 'piece']) {
      if (p[key] !== undefined && typeof p[key] !== 'string') errors.push(`params.${key}: must be a string when present`);
    }
    if (p.askParent !== undefined && !isBool(p.askParent)) errors.push('params.askParent: must be a boolean when present');
    return;
  }

  // Shouldn't reach here because kind-check is done by caller.
  errors.push(`command: unknown kind "${String(command)}"`);
}

export function validateCommandEnvelope(env) {
  const errors = [];
  if (!env || typeof env !== 'object') {
    return result(['CommandEnvelope: not an object']);
  }
  if (!isStr(env.commandId)) errors.push('commandId: required string');
  if (env.command === undefined || env.command === null) {
    errors.push('command: required');
  } else if (!isCommandKind(env.command)) {
    errors.push(`command: unknown kind "${String(env.command)}"`);
  } else {
    validateCommandParams(env.command, env.params, errors);
  }
  if (env.targetDevice !== undefined && !isStr(env.targetDevice)) {
    errors.push('targetDevice: must be string when present');
  }
  if (env.targetScreen !== undefined && !isStr(env.targetScreen)) {
    errors.push('targetScreen: must be string when present');
  }
  if (env.ts !== undefined && !isStr(env.ts)) {
    errors.push('ts: must be ISO string when present');
  }
  if (env.origin !== undefined) validateOrigin(env.origin, errors);
  return result(errors);
}

// --- Command ack -----------------------------------------------------------

/**
 * Build a CommandAck (§6.3, §9.8).
 */
export function buildCommandAck({
  deviceId,
  commandId,
  ok,
  error,
  code,
  appliedAt,
  handoff,
  appliedAs,
  requestedOp,
  note,
} = {}) {
  const ack = {
    topic: 'device-ack',
    deviceId,
    commandId,
    ok,
    appliedAt: appliedAt ?? nowIso(),
  };
  if (error !== undefined) ack.error = error;
  if (code !== undefined) ack.code = code;
  if (handoff !== undefined) ack.handoff = handoff;
  // How a queue command was actually applied, when it differs from what was
  // asked — e.g. Add only turns a `play-now` into an `add` (RQ-PLAY-10).
  if (appliedAs !== undefined) ack.appliedAs = appliedAs;
  if (requestedOp !== undefined) ack.requestedOp = requestedOp;
  // Done, with words for the person who asked.
  if (note !== undefined) ack.note = note;
  return ack;
}

export function validateCommandAck(ack) {
  const errors = [];
  if (!ack || typeof ack !== 'object') {
    return result(['CommandAck: not an object']);
  }
  if (ack.topic !== undefined && ack.topic !== 'device-ack') {
    errors.push('topic: must be "device-ack" when present');
  }
  if (!isStr(ack.deviceId))  errors.push('deviceId: required string');
  if (!isStr(ack.commandId)) errors.push('commandId: required string');
  if (ack.ok === undefined || ack.ok === null) {
    errors.push('ok: required boolean');
  } else if (!isBool(ack.ok)) {
    errors.push('ok: must be boolean');
  }
  if (ack.error !== undefined && typeof ack.error !== 'string') {
    errors.push('error: must be string when present');
  }
  if (ack.note !== undefined && typeof ack.note !== 'string') errors.push('note: must be string when present');
  if (ack.code !== undefined && typeof ack.code !== 'string') {
    errors.push('code: must be string when present');
  }
  if (ack.appliedAt !== undefined && !isStr(ack.appliedAt)) {
    errors.push('appliedAt: must be ISO string when present');
  }
  // `brief`: a play shown briefly over the programme (RQ-PLAY-11, playerFeatures.mjs).
  // A mix change answers the channel it moved: `{ channel, level, muted, revision }` (audio mix, spec §6b).
  const isMixApplied = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && isStr(v.channel);
  if (ack.appliedAs !== undefined && !isQueueOp(ack.appliedAs) && ack.appliedAs !== 'brief' && !isMixApplied(ack.appliedAs)) {
    errors.push('appliedAs: must be a queue op, "brief" or a mix change when present');
  }
  if (ack.requestedOp !== undefined && !isQueueOp(ack.requestedOp)) errors.push('requestedOp: must be a queue op when present');
  if (ack.handoff !== undefined) {
    const checked = validateHandoffResult(ack.handoff);
    if (!checked.valid) errors.push(...checked.errors.map((error) => `handoff.${error}`));
  }
  return result(errors);
}

// --- Device state broadcast ------------------------------------------------

/**
 * Build a DeviceStateBroadcast (§6.4, §9.7).
 */
export function buildDeviceStateBroadcast({
  deviceId,
  snapshot,
  reason,
  ts,
} = {}) {
  return {
    topic: 'device-state',
    deviceId,
    snapshot: legacySnapshot(snapshot),
    reason,
    ts: ts ?? nowIso(),
  };
}

/**
 * The direct reply that ends a device-state replay. A screen the server has
 * never heard from gets no replay, so without this "no answer yet" and
 * "nothing to say" look the same to the client. `topics` are the device-state
 * topics that one subscribe asked for, with a snapshot or without. It carries
 * no `topic`, so a client that does not know it treats it like any other
 * direct reply (`bus_ack`) and drops it.
 */
export function buildDeviceStateReplayComplete({ topics }) {
  return { type: DEVICE_STATE_REPLAY_COMPLETE, topics: [...topics], ts: nowIso() };
}

export function validateDeviceStateBroadcast(msg) {
  const errors = [];
  if (!msg || typeof msg !== 'object') {
    return result(['DeviceStateBroadcast: not an object']);
  }
  if (msg.topic !== undefined && msg.topic !== 'device-state') {
    errors.push('topic: must be "device-state" when present');
  }
  if (!isStr(msg.deviceId)) errors.push('deviceId: required string');
  if (!DEVICE_STATE_REASONS.includes(msg.reason)) {
    errors.push(
      `reason: must be one of ${DEVICE_STATE_REASONS.join('|')}`,
    );
  }
  if (!msg.snapshot || typeof msg.snapshot !== 'object') {
    errors.push('snapshot: required object');
  } else {
    const r = validateSessionSnapshot(msg.snapshot);
    if (!r.valid) errors.push(`snapshot: ${r.errors.join('; ')}`);
  }
  if (msg.ts !== undefined && !isStr(msg.ts)) {
    errors.push('ts: must be ISO string when present');
  }
  return result(errors);
}

// --- Playback state broadcast ----------------------------------------------

/**
 * Build a PlaybackStateBroadcast (§9.10). Throws TypeError if state is not
 * one of the canonical broadcast states.
 */
export function buildPlaybackStateBroadcast({
  identity,
  clientId,
  deviceId,
  ownerId,
  revision,
  origin,
  sessionId,
  displayName,
  state,
  currentItem,
  position,
  duration,
  config,
  queue,
  connected,
  lastHeardAt,
  reason,
  ts,
} = {}) {
  if (!PLAYBACK_BROADCAST_STATES.includes(state)) {
    throw new TypeError(
      `buildPlaybackStateBroadcast: invalid state "${String(state)}"; `
      + `must be one of ${PLAYBACK_BROADCAST_STATES.join('|')}`,
    );
  }
  const message = {
    topic: 'playback_state',
    clientId: clientId ?? identity?.clientId,
    sessionId,
    displayName: displayName ?? identity?.name,
    state,
    currentItem: currentItem ?? null,
    position,
    duration,
    config,
    ts: ts ?? nowIso(),
  };
  if (identity !== undefined) message.identity = identity;
  if (deviceId !== undefined || identity?.deviceId) message.deviceId = deviceId ?? identity.deviceId;
  if (ownerId !== undefined) message.ownerId = ownerId;
  if (revision !== undefined) message.revision = revision;
  if (origin !== undefined) message.origin = origin;
  if (queue !== undefined) message.queue = queue;
  if (connected !== undefined) message.connected = connected;
  if (lastHeardAt !== undefined) message.lastHeardAt = lastHeardAt;
  if (reason !== undefined) message.reason = reason;
  return message;
}

export function validatePlaybackStateBroadcast(msg) {
  const errors = [];
  if (!msg || typeof msg !== 'object') {
    return result(['PlaybackStateBroadcast: not an object']);
  }
  if (msg.topic !== undefined && msg.topic !== 'playback_state') {
    errors.push('topic: must be "playback_state" when present');
  }
  if (!isStr(msg.clientId))    errors.push('clientId: required string');
  if (!isStr(msg.sessionId))   errors.push('sessionId: required string');
  if (!isStr(msg.displayName)) errors.push('displayName: required string');
  if (!msg.identity || typeof msg.identity !== 'object') errors.push('identity: required object');
  else {
      if (!isStr(msg.identity.clientId)) errors.push('identity.clientId: required string');
      if (!isStr(msg.identity.deviceId)) errors.push('identity.deviceId: required string');
      if (!isStr(msg.identity.name)) errors.push('identity.name: required string');
      if (!isStr(msg.identity.connectedAt)) errors.push('identity.connectedAt: required string');
      if (msg.identity.room !== undefined && !isStr(msg.identity.room)) errors.push('identity.room: must be string when present');
  }
  if (!isStr(msg.deviceId)) errors.push('deviceId: required string');
  if (!isStr(msg.ownerId)) errors.push('ownerId: required string');
  if (!Number.isInteger(msg.revision) || msg.revision < 0) errors.push('revision: required non-negative integer');
  if (msg.origin !== undefined) validateOrigin(msg.origin, errors);
  if (!PLAYBACK_BROADCAST_STATES.includes(msg.state)) {
    errors.push(
      `state: must be one of ${PLAYBACK_BROADCAST_STATES.join('|')}`,
    );
  }
  if (msg.currentItem !== null && msg.currentItem !== undefined) {
    const r = validatePlayableItem(msg.currentItem);
    if (!r.valid) errors.push(`currentItem: ${r.errors.join('; ')}`);
  }
  if (!isNum(msg.position)) errors.push('position: required number');
  if (!isNum(msg.duration)) errors.push('duration: required number');
  if (!msg.config || typeof msg.config !== 'object') {
    errors.push('config: required object');
  }
  if (!msg.queue || typeof msg.queue !== 'object' || !Array.isArray(msg.queue.items)) errors.push('queue: required queue snapshot');
  if (!isBool(msg.connected)) errors.push('connected: required boolean');
  if (!isStr(msg.lastHeardAt)) errors.push('lastHeardAt: required string');
  if (msg.reason !== undefined && !['initial', 'change', 'heartbeat', 'disconnect'].includes(msg.reason)) errors.push('reason: invalid when present');
  if (msg.ts !== undefined && !isStr(msg.ts)) {
    errors.push('ts: must be ISO string when present');
  }
  return result(errors);
}
