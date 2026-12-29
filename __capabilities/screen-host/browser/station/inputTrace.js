import getLogger from '../../../../frontend/src/lib/logging/Logger.js';

const sources = new Set(['keyboard', 'remote', 'numpad', 'gamepad', 'touch', 'mouse', 'pen']);
const actions = new Set(['navigate', 'select', 'escape', 'home', 'menu:open', 'media:play',
  'media:queue', 'media:playback', 'media:rate', 'display:volume', 'display:shader',
  'display:sleep', 'display:overlay', 'pip:doorbell']);
const dispositions = new Set(['captured', 'dispatched', 'unhandled', 'unmapped', 'suppressed', 'failed']);
const phases = new Set(['received', 'mapped', 'delivered', 'connected', 'disconnected', 'repeats']);
const traces = new WeakMap();
let sequence = 0;
const nextId = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + '-' + (++sequence);

// The hotplug host and phone commands share this bus with the primary adapter.
export function bindInputTrace(bus, trace) {
  if (bus && trace) traces.set(bus, trace);
  return () => {
    if (bus && traces.get(bus) === trace) traces.delete(bus);
  };
}

export function createInputTrace({ logger, stationId, appId, enabled, now = () => performance.now() }) {
  const pending = new Map();
  const repeats = new Map();
  let active = enabled === true;

  function record(id, phase, action, outcome) {
    const press = pending.get(id);
    if (!press || !phases.has(phase)) return;
    const fields = { id, stationId, appId, deviceClass: press.source, phase,
      elapsedMs: Math.max(0, Math.round(now() - press.start)) };
    if (actions.has(action)) fields.action = action;
    if (dispositions.has(outcome)) fields.disposition = outcome;
    if (phase === 'repeats') fields.count = press.count;
    if (phase !== 'received' && phase !== 'mapped') pending.delete(id);
    try {
      logger ??= getLogger().child({ component: 'StationInput' });
      logger.info('station.input', fields);
    } catch {
      // Diagnostics must never interrupt delivery.
    }
  }

  function begin(source, phase = 'received') {
    if (!active || !sources.has(source) || !phases.has(phase)) return '';
    const id = nextId();
    pending.set(id, { source, start: now() });
    record(id, phase);
    return id;
  }

  function repeat(source, action) {
    if (!active || !sources.has(source)) return;
    const safeAction = actions.has(action) ? action : undefined;
    const key = source + '/' + safeAction;
    if (!repeats.has(key)) {
      const id = nextId();
      pending.set(id, { source, start: now(), count: 0 });
      const timer = setTimeout(() => {
        repeats.delete(key);
        record(id, 'repeats', safeAction);
      }, 1000);
      repeats.set(key, { id, timer });
    }
    pending.get(repeats.get(key).id).count++;
  }

  function dispose() {
    active = false;
    for (const { timer } of repeats.values()) clearTimeout(timer);
    repeats.clear();
    pending.clear();
  }

  return { begin, record, repeat, dispose };
}

export function gamepadSignal(bus, phase, outcome) {
  const trace = traces.get(bus);
  if (!trace) return;
  const id = trace.begin('gamepad', phase);
  if (outcome) trace.record(id, 'delivered', undefined, outcome);
}

// Keep correlation out of the payload. A synthetic key fallback is still part
// of the same press, so finalize only after the complete dispatch returns.
export function emitInput(bus, source, mapping, repeat = false, dispatch) {
  const trace = traces.get(bus);
  const action = mapping?.action;
  if (repeat) trace?.repeat?.(source, action);
  const id = repeat ? '' : trace?.begin(source);
  if (!mapping) {
    if (id) trace.record(id, 'delivered', undefined, 'unmapped');
    return;
  }
  const emit = report => report
    ? bus?.emit(action, mapping.payload, report)
    : bus?.emit(action, mapping.payload);
  if (!id) {
    // A repeat is accounted for by its bucket, including when no owner listens.
    const send = () => emit(trace && repeat ? () => {} : undefined);
    return dispatch ? dispatch(send) : send();
  }
  trace.record(id, 'mapped', action);
  let outcome = 'unhandled';
  try {
    const send = () => emit(value => { outcome = value; });
    const result = dispatch ? dispatch(send) : send();
    if (result === 'keydown') outcome = 'dispatched';
    trace.record(id, 'delivered', action, outcome);
    return result;
  } catch (error) {
    trace.record(id, 'delivered', action, 'failed');
    throw error;
  }
}
