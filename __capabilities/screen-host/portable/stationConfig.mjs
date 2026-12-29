const boolean = value => typeof value === 'boolean';
const level = value => Number.isFinite(value) && value >= 0 && value <= 1;
const dimension = value => Number.isSafeInteger(value) && value > 0;
export const STATION_INPUT_TYPES = Object.freeze(['keyboard', 'numpad', 'remote', 'touch', 'gamepad', 'mouse', 'pointer']);
export const STATION_SIGNALS = Object.freeze({
  sources: Object.freeze([...STATION_INPUT_TYPES, 'pen']),
  actions: Object.freeze(['navigate', 'select', 'escape', 'home', 'menu:open', 'media:play',
  'media:queue', 'media:playback', 'media:rate', 'display:volume', 'display:shader',
  'display:sleep', 'display:overlay', 'pip:doorbell']),
  phases: Object.freeze(['received', 'mapped', 'delivered', 'connected', 'disconnected', 'repeats']),
  dispositions: Object.freeze(['captured', 'dispatched', 'unhandled', 'unmapped', 'suppressed', 'failed']),
});
const inputType = value => STATION_INPUT_TYPES.includes(value);
const schema = {
  diagnostics: boolean,
  input: {
    type: inputType,
    types: value => Array.isArray(value) && value.every(inputType),
    gestures: { tap: value => value === 'select' },
  },
  resolution: { width: dimension, height: dimension },
  audio: { level, ceiling: level, mute: boolean },
  controls: { volume: boolean, mute: boolean },
};

function plain(value) {
  return value !== null && typeof value === 'object'
    && [null, Object.prototype].includes(Object.getPrototypeOf(value));
}

function apply(value, target, fields, layer, sources, issues, prefix = '') {
  if (!plain(value)) {
    issues.push({ layer, path: prefix || '$' });
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    const path = prefix ? prefix + '.' + key : key;
    const rule = Object.hasOwn(fields, key) && fields[key];
    if (plain(rule)) {
      const nested = target[key] ?? {};
      apply(item, nested, rule, layer, sources, issues, path);
      if (Object.keys(nested).length) target[key] = nested;
    } else if (!rule || !rule(item)) {
      issues.push({ layer, path });
    } else {
      // A higher layer replaces the entire device list. Within one layer
      // prefer a valid list over the legacy scalar, regardless of key order.
      if (path === 'input.type' || path === 'input.types') {
        if (key === 'type' && sources['input.types'] === layer) continue;
        const other = key === 'type' ? 'types' : 'type';
        delete target[other];
        delete sources['input.' + other];
      }
      if (path === 'audio.ceiling' && item > target[key]) continue;
      if (prefix === 'controls' && target[key] === false) continue;
      target[key] = Array.isArray(item) ? [...item] : item;
      sources[path] = layer;
    }
  }
}

export function resolveStationConfig({ fleet, kind, legacy, device, instance } = {}) {
  const values = { diagnostics: false };
  const sources = { diagnostics: 'builtin' };
  const issues = [];
  for (const [layer, block] of Object.entries({ fleet, kind, legacy, device, instance })) {
    if (block !== undefined) apply(block, values, schema, layer, sources, issues);
  }
  return { values, sources, issues };
}

// Keep the hardware directory available to existing callers. Only selected
// settings cross into the shell, never the device's bindings or grants.
export function stationSettingsFor(data, devices, kind, deviceId) {
  const types = data?.stationTypes;
  const layers = {
    fleet: data?.stationDefaults,
    kind: kind && plain(types) && Object.hasOwn(types, kind) ? types[kind] : undefined,
    device: deviceId && Object.hasOwn(devices, deviceId) ? devices[deviceId]?.station : undefined,
  };
  const issues = [];
  if (types !== undefined && !plain(types)) issues.push({ layer: 'kind', path: 'stationTypes' });
  const settings = { issues };
  for (const [layer, block] of Object.entries(layers)) {
    if (block !== undefined) {
      settings[layer] = {};
      apply(block, settings[layer], schema, layer, {}, issues);
    }
  }
  return settings;
}
