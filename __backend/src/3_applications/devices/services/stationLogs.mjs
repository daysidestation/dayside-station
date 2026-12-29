import { stationTypes } from '../../../../../shared/registration/generated/catalog.mjs';
import { STATION_INPUT_TYPES, STATION_SIGNALS } from '../../../../../__capabilities/screen-host/portable/stationConfig.mjs';

const { actions, phases, dispositions, sources } = STATION_SIGNALS;

export function stationLogs(deviceId) {
  if (!/^[a-z0-9][a-z0-9_-]{0,99}$/i.test(deviceId)) return {};
  const device = `"context.deviceId":="${deviceId}"`;
  return {
    logs: `${device} AND (_msg:="station.input" OR _msg:="station.health")`,
    healthLogs: `${device} AND _msg:="station.health"`,
    acceptsLog: row => row?.['context.deviceId'] === deviceId && isStationEvent(row._msg),
  };
}

export const isStationEvent = name => name === 'station.input' || name === 'station.health';

// VictoriaLogs flattens the browser logger's data object and returns scalar strings.
// Never pass through arbitrary fields (including the generic log event's text).
export function stationEvent(row) {
  const event = row._msg;
  const station = {};
  const kind = row['data.kind'] ?? row['data.stationId'];
  if (typeof kind === 'string' && Object.hasOwn(stationTypes, kind)) station.kind = kind;
  function choice(key, options) {
    const value = row['data.' + key];
    if (options.includes(value)) station[key] = value;
  }
  function number(key, min, max) {
    const value = row['data.' + key];
    if (typeof value !== 'number' && !(typeof value === 'string' && /^\d{1,10}(?:\.\d{1,16})?$/.test(value))) return;
    const n = Number(value);
    if (n >= min && n <= max && (key === 'dpr' || Number.isInteger(n))) station[key] = n;
  }
  if (event === 'station.input') {
    choice('deviceClass', sources);
    choice('action', actions);
    choice('phase', phases);
    choice('disposition', dispositions);
    number('elapsedMs', 0, 3600000);
    number('count', 1, 1000000);
  } else {
    number('width', 1, 65535);
    number('height', 1, 65535);
    number('dpr', 0.01, 32);
    choice('orientation', ['portrait', 'landscape', 'square']);
    choice('inputHealth', ['ready', 'failed', 'pending', 'disabled']);
    const input = row['data.input'];
    if (input === 'none' || (typeof input === 'string' && input.length <= 100
      && input.split(',').every(type => STATION_INPUT_TYPES.includes(type)))) {
      station.input = input;
    }
    const online = row['data.online'];
    if ([true, false, 'true', 'false'].includes(online)) station.online = online === true || online === 'true';
  }
  const at = typeof row._time === 'string' && Number.isFinite(Date.parse(row._time)) ? new Date(row._time).toISOString() : null;
  const level = ['info', 'warn', 'error', 'debug'].includes(row.level) ? row.level : 'info';
  const text = Object.entries(station).map(([key, value]) => `${key}=${value}`).join(' · ');
  return { at, level, event, text, device: null, station };
}
