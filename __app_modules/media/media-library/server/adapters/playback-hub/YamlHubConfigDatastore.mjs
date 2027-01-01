/**
 * YamlHubConfigDatastore — IHubConfigRepository via YAML file I/O.
 *
 * Reads + writes the playback hub's `devices.yml`. Used by DaysideStation to
 * remotely edit the hub config; the hub then rsyncs the file within 60s.
 *
 * Design notes:
 *   - Read path validates against the same 11 rules as the hub-side
 *     `__capabilities/playback/services/playback-hub/validate_config.py`. Drift is caught by the
 *     shared fixture set under `tests/fixtures/playback-hub/`.
 *   - Write path is atomic: write to a staging file, then rename. On rename
 *     failure the original file is intact.
 *   - Concurrent saves are serialized by an in-process Promise-chain mutex,
 *     so two simultaneous PATCH/PUT requests within DS don't lose either
 *     write at the YAML level. (Cross-process locking via flock is future
 *     work — DS runs single-process today.)
 *   - A save amends the file as it is at that moment. Top-level blocks the app
 *     does not model (e.g. `intake`), unknown keys inside devices (matched by
 *     color), their volume and windows (by start and end) and scheduled fires
 *     (by id) stay, as do comments outside what changed. A file that cannot be
 *     read or parsed is never overwritten.
 *   - HubDevice `extras` carries unmodeled device keys (e.g. the per-device
 *     `queue` default-queue field) to the application.
 */

import yaml from 'js-yaml';
import { parseDocument } from 'yaml';

import { IHubConfigRepository } from '../../application/playback-hub/ports/IHubConfigRepository.mjs';
import { HubConfig } from '../../domain/playback-hub/entities/HubConfig.mjs';
import { HubDevice } from '../../domain/playback-hub/entities/HubDevice.mjs';
import { ScheduledFire } from '../../domain/playback-hub/entities/ScheduledFire.mjs';
import { SlotPosition } from '../../domain/playback-hub/value-objects/SlotPosition.mjs';
import { SlotColor } from '../../domain/playback-hub/value-objects/SlotColor.mjs';
import { SlotClass } from '../../domain/playback-hub/value-objects/SlotClass.mjs';
import { VolumeBounds } from '../../domain/playback-hub/value-objects/VolumeBounds.mjs';
import { ContinuousSchedule } from '../../domain/playback-hub/value-objects/ContinuousSchedule.mjs';
import { DayPattern } from '../../domain/playback-hub/value-objects/DayPattern.mjs';
import { QueueRef } from '../../domain/playback-hub/value-objects/QueueRef.mjs';
import { ValidationError } from '#domains/core/errors/ValidationError.mjs';
import { InfrastructureError } from '#system/utils/errors/InfrastructureError.mjs';
import {
  deleteFileStrictAsync, readTextFromPathAsync, renameFileAsync, writeTextFileStrictAsync,
} from '#system/utils/FileIO.mjs';
import { amendYamlText } from '#system/utils/yamlAmend.mjs';

const VALID_CLASS = new Set(['private', 'public']);
const VALID_DAY_STRINGS = new Set(['all', 'weekdays', 'weekends']);
const VALID_DAY_NAMES = new Set(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);

const MODELED_DEVICE_KEYS = new Set([
  'slot', 'color', 'mac', 'class', 'ha_entity_id', 'ha_turn_off_on_stop',
  'volume', 'schedules'
]);
const MODELED_TOP_KEYS = ['devices', 'scheduled', 'dayside_station'];
const MODELED_VOLUME_KEYS = ['default', 'min', 'max', 'explicit_max', 'explicitMax'];
const MODELED_SCHEDULE_KEYS = ['start', 'end', 'queue', 'shuffle'];
const MODELED_FIRE_KEYS = ['id', 'time', 'target', 'queue', 'days', 'duration_min', 'volume_override'];

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function serializeVolumeBounds(bounds) {
  const out = {};
  for (const key of ['default', 'min', 'max']) {
    if (bounds.hasExplicit(key)) out[key] = bounds[key];
  }
  if (bounds.explicitMax !== null && bounds.explicitMax !== undefined) out.explicit_max = bounds.explicitMax;
  return out;
}

export function serializeHubDevice(device) {
  const out = {
    slot: device.position.value,
    color: device.color.value,
    mac: device.mac,
    class: device.class.value
  };
  if (device.haEntityId !== null) out.ha_entity_id = device.haEntityId;
  if (device.haTurnOffOnStop) out.ha_turn_off_on_stop = true;
  const volume = serializeVolumeBounds(device.volumeBounds);
  if (Object.keys(volume).length > 0) out.volume = volume;
  if (device.continuousSchedules.length > 0) {
    out.schedules = device.continuousSchedules.map(schedule => {
      const entry = { start: schedule.start, end: schedule.end, queue: schedule.queue.toString() };
      if (schedule.shuffle) entry.shuffle = true;
      return entry;
    });
  }
  if (device.extras !== null) {
    for (const key of Object.keys(device.extras)) {
      if (!(key in out)) out[key] = device.extras[key];
    }
  }
  return out;
}

export function serializeHubConfig(config) {
  const out = { devices: config.devices.map(serializeHubDevice) };
  if (config.scheduledFires.length > 0) {
    out.scheduled = config.scheduledFires.map(fire => {
      const entry = {
        id: fire.id, time: fire.time, target: fire.target,
        queue: fire.queue.toString(), days: fire.days.value
      };
      if (fire.durationMin !== null) entry.duration_min = fire.durationMin;
      if (fire.volumeOverride !== null) entry.volume_override = fire.volumeOverride;
      return entry;
    });
  }
  if (config.daysideStation !== null) out.dayside_station = { ...config.daysideStation };
  return out;
}

function unmodeled(entry, modeled) {
  if (!isPlainObject(entry)) return {};
  return Object.fromEntries(Object.entries(entry).filter(([key]) => !modeled.includes(key)));
}

function keepDeviceKeys(next, old) {
  const out = { ...next, ...unmodeled(old, [...MODELED_DEVICE_KEYS]) };
  const volume = { ...next.volume, ...unmodeled(old.volume, MODELED_VOLUME_KEYS) };
  if (Object.keys(volume).length > 0) out.volume = volume;
  // A window has no id: its start and end are what name it.
  if (next.schedules && Array.isArray(old.schedules)) {
    out.schedules = next.schedules.map(window => ({
      ...window,
      ...unmodeled(old.schedules.find(w => w?.start === window.start && w?.end === window.end), MODELED_SCHEDULE_KEYS)
    }));
  }
  return out;
}

/**
 * The app's view of the file (`next`) with everything it does not model taken
 * from what the file holds now (`current`). Only entries in `next` survive.
 */
function keepUnmodeled(next, current) {
  if (current === null) return next;
  const devices = Array.isArray(current.devices) ? current.devices.filter(isPlainObject) : [];
  const fires = new Map((Array.isArray(current.scheduled) ? current.scheduled : [])
    // The same fallback id the read path gives a fire without one.
    .map((fire, i) => [typeof fire?.id === 'string' && fire.id.length > 0 ? fire.id : `fire-${i + 1}`, fire]));
  const out = {
    ...unmodeled(current, MODELED_TOP_KEYS),
    ...next,
    devices: next.devices.map(device => {
      const old = devices.find(d => d.color === device.color) ?? devices.find(d => d.mac === device.mac);
      return old ? keepDeviceKeys(device, old) : device;
    })
  };
  if (next.scheduled) {
    out.scheduled = next.scheduled.map(fire => ({ ...unmodeled(fires.get(fire.id), MODELED_FIRE_KEYS), ...fire }));
  }
  return out;
}

export class YamlHubConfigDatastore extends IHubConfigRepository {
  /** @type {string} */ #yamlPath;
  /** @type {object} */ #logger;
  /** @type {Promise<unknown>} */ #saveMutex = Promise.resolve();

  /**
   * @param {{ yamlPath: string, logger?: object }} opts
   */
  constructor({ yamlPath, logger } = {}) {
    super();
    if (typeof yamlPath !== 'string' || yamlPath.length === 0) {
      throw new InfrastructureError('YamlHubConfigDatastore requires yamlPath', {
        code: 'MISSING_CONFIG', field: 'yamlPath'
      });
    }
    this.#yamlPath = yamlPath;
    this.#logger = logger || console;
  }

  /** @returns {Promise<HubConfig>} */
  async getConfig() {
    let raw;
    try {
      raw = await readTextFromPathAsync(this.#yamlPath);
    } catch (err) {
      throw new InfrastructureError(`failed to read ${this.#yamlPath}: ${err.message}`, {
        code: 'YAML_READ_FAILED', cause: err.message
      });
    }
    let parsed;
    try {
      parsed = yaml.load(raw);
    } catch (err) {
      throw new ValidationError(`malformed YAML in ${this.#yamlPath}: ${err.message}`, {
        code: 'YAML_PARSE_FAILED'
      });
    }
    this.#validate(parsed);
    return this.#build(parsed);
  }

  /** @param {HubConfig} hubConfig @returns {Promise<void>} */
  async saveConfig(hubConfig) {
    if (!(hubConfig instanceof HubConfig)) {
      throw new ValidationError('saveConfig requires a HubConfig instance', {
        code: 'INVALID_HUB_CONFIG', value: hubConfig
      });
    }
    // Chain onto the existing mutex so concurrent saves run serially. Catch
    // is attached AFTER awaiting so the caller still sees the rejection, but
    // the mutex itself never carries a rejected state (a single failure
    // would otherwise block every subsequent save).
    const next = this.#saveMutex.then(() => this.#doSave(hubConfig));
    this.#saveMutex = next.catch(() => {});
    return next;
  }

  // -----------------------------------------------------------------------
  // Private — validation (JS-side mirror of validate_config.py)
  // -----------------------------------------------------------------------

  /**
   * Validate the parsed YAML against the 11 rules defined in
   * `__capabilities/playback/services/playback-hub/validate_config.py`. The fixture set under
   * `tests/fixtures/playback-hub/` keeps the two validators in lockstep.
   * @param {object} doc
   * @private
   */
  #validate(doc) {
    // Rule 1: top-level is a mapping (non-null plain object).
    if (!isPlainObject(doc)) {
      throw new ValidationError('config validation failed: YAML root must be a mapping', {
        code: 'YAML_NOT_MAPPING'
      });
    }

    // Rule 2: `devices` is a non-empty list.
    const devices = doc.devices;
    if (!Array.isArray(devices) || devices.length === 0) {
      throw new ValidationError('config validation failed: `devices` must be a non-empty list', {
        code: 'DEVICES_EMPTY'
      });
    }

    const seenColors = [];
    const seenMacs = [];
    for (let i = 0; i < devices.length; i++) {
      const dev = devices[i];
      if (!isPlainObject(dev)) {
        throw new ValidationError(`config validation failed: devices[${i}] must be a mapping`, {
          code: 'DEVICE_NOT_MAPPING', index: i
        });
      }
      const color = dev.color;
      if (!color) {
        throw new ValidationError(`config validation failed: devices[${i}] missing canonical id 'color'`, {
          code: 'DEVICE_MISSING_COLOR', index: i
        });
      }
      // Rule 3: color uniqueness.
      if (seenColors.includes(color)) {
        throw new ValidationError(`config validation failed: duplicate color '${color}'`, {
          code: 'DUPLICATE_COLOR', value: color
        });
      }
      seenColors.push(color);

      // Rule 4: MAC uniqueness (when present).
      const mac = dev.mac;
      if (mac) {
        if (seenMacs.includes(mac)) {
          throw new ValidationError(`config validation failed: duplicate mac '${mac}' (device '${color}')`, {
            code: 'DUPLICATE_MAC', value: mac
          });
        }
        seenMacs.push(mac);
      }

      // Rule 5: class enum (default 'private').
      const cls = dev.class === undefined ? 'private' : dev.class;
      if (!VALID_CLASS.has(cls)) {
        throw new ValidationError(
          `config validation failed: device '${color}' class must be private or public, got '${cls}'`,
          { code: 'INVALID_CLASS', value: cls }
        );
      }

      // Rule 6: public requires ha_entity_id.
      if (cls === 'public' && !dev.ha_entity_id) {
        throw new ValidationError(
          `config validation failed: public device '${color}' requires ha_entity_id`,
          { code: 'PUBLIC_REQUIRES_HA_ENTITY', color }
        );
      }

      // Optional ordered wind-down + shuffled fallback session profile.
      if ('wind_down' in dev) {
        const profile = dev.wind_down;
        const invalid = (message) => {
          throw new ValidationError(`config validation failed: device '${color}' ${message}`, {
            code: 'INVALID_WIND_DOWN', color
          });
        };
        if (!isPlainObject(profile) || !profile.fallback_queue) invalid('wind_down requires fallback_queue');
        if (!dev.queue || dev.shuffle) invalid('wind_down requires ordered primary queue');
        for (const [field, fallback, minimum] of [['max_session_seconds', 18000, 1], ['reconnect_seconds', 120, 0]]) {
          const value = profile[field] === undefined ? fallback : profile[field];
          if (!Number.isInteger(value) || value < minimum) invalid(`wind_down.${field} must be an integer >= ${minimum}`);
        }
        if ((dev.schedules?.length ?? 0) > 0 || dev.alternate_queue || dev.bumper) {
          invalid('wind_down cannot also use schedules, alternate_queue or bumper');
        }
      }

      // Rule 7: volume bounds.
      if ('volume' in dev && dev.volume !== null && dev.volume !== undefined) {
        this.#validateVolume(color, dev.volume);
      }
    }

    // Rule 8 + 9 + 10: scheduled[] rules.
    const scheduled = doc.scheduled;
    if (scheduled !== undefined && scheduled !== null) {
      if (!Array.isArray(scheduled)) {
        throw new ValidationError(
          `config validation failed: 'scheduled' must be a list`,
          { code: 'SCHEDULED_NOT_LIST' }
        );
      }
      for (let i = 0; i < scheduled.length; i++) {
        const sch = scheduled[i];
        if (!isPlainObject(sch)) {
          throw new ValidationError(`config validation failed: scheduled[${i}] must be a mapping`, {
            code: 'SCHEDULED_NOT_MAPPING', index: i
          });
        }
        if (!seenColors.includes(sch.target)) {
          throw new ValidationError(
            `config validation failed: scheduled[${i}] target '${sch.target}' not a known device color`,
            { code: 'SCHEDULED_TARGET_UNKNOWN', index: i, target: sch.target }
          );
        }
        if (!sch.time) {
          throw new ValidationError(`config validation failed: scheduled[${i}] missing 'time'`, {
            code: 'SCHEDULED_MISSING_TIME', index: i
          });
        }
        if (!sch.queue) {
          throw new ValidationError(`config validation failed: scheduled[${i}] missing 'queue'`, {
            code: 'SCHEDULED_MISSING_QUEUE', index: i
          });
        }
        const days = sch.days === undefined ? 'all' : sch.days;
        if (typeof days === 'string') {
          if (!VALID_DAY_STRINGS.has(days)) {
            throw new ValidationError(
              `config validation failed: scheduled[${i}] days string must be all|weekdays|weekends, got '${days}'`,
              { code: 'SCHEDULED_DAYS_BAD', index: i, value: days }
            );
          }
        } else if (Array.isArray(days)) {
          for (const d of days) {
            if (!VALID_DAY_NAMES.has(d)) {
              throw new ValidationError(
                `config validation failed: scheduled[${i}] days list contains invalid day '${d}'`,
                { code: 'SCHEDULED_DAYS_BAD', index: i, value: d }
              );
            }
          }
        } else {
          throw new ValidationError(
            `config validation failed: scheduled[${i}] days must be string or list`,
            { code: 'SCHEDULED_DAYS_BAD', index: i, value: days }
          );
        }
      }
    }

    // Rule 11: dayside_station.base_url.
    const ds = doc.dayside_station;
    if (ds !== undefined && ds !== null) {
      if (!isPlainObject(ds)) {
        throw new ValidationError('config validation failed: dayside_station must be a mapping', {
          code: 'DS_NOT_MAPPING'
        });
      }
      if (!ds.base_url) {
        throw new ValidationError(
          'config validation failed: dayside_station.base_url is required when dayside_station block is present',
          { code: 'DS_MISSING_BASE_URL' }
        );
      }
    }
  }

  /** @private */
  #validateVolume(color, vol) {
    if (!isPlainObject(vol)) {
      throw new ValidationError(`config validation failed: device '${color}' volume must be a mapping`, {
        code: 'INVALID_VOLUME', color
      });
    }
    const vmin = vol.min === undefined ? 0 : vol.min;
    const vmax = vol.max === undefined ? 100 : vol.max;
    const vdef = vol.default === undefined ? 60 : vol.default;
    for (const [k, v] of [['min', vmin], ['max', vmax], ['default', vdef]]) {
      if (typeof v !== 'number' || v < 0 || v > 100) {
        throw new ValidationError(
          `config validation failed: device '${color}' volume.${k} must be 0-100, got ${JSON.stringify(v)}`,
          { code: 'INVALID_VOLUME', color, field: k, value: v }
        );
      }
    }
    if (!(vmin <= vdef && vdef <= vmax)) {
      throw new ValidationError(
        `config validation failed: device '${color}' volume: min(${vmin}) <= default(${vdef}) <= max(${vmax}) violated`,
        { code: 'INVALID_VOLUME_BOUNDS', color }
      );
    }
    if (vol.explicit_max !== undefined && vol.explicit_max !== null
        && (typeof vol.explicit_max !== 'number' || vol.explicit_max < vmax || vol.explicit_max > 100)) {
      throw new ValidationError(
        `config validation failed: device '${color}' volume.explicit_max must be ${vmax}-100, got ${JSON.stringify(vol.explicit_max)}`,
        { code: 'INVALID_VOLUME', color, field: 'explicit_max', value: vol.explicit_max }
      );
    }
  }

  // -----------------------------------------------------------------------
  // Private — build HubConfig from validated YAML
  // -----------------------------------------------------------------------

  /**
   * @param {object} doc
   * @returns {HubConfig}
   * @private
   */
  #build(doc) {
    const devices = doc.devices.map((dev, i) => {
      const slotPos = typeof dev.slot === 'number' && Number.isInteger(dev.slot) && dev.slot >= 1
        ? dev.slot
        : i + 1; // fallback ordinal — validator didn't require slot
      const cls = dev.class === undefined ? 'private' : dev.class;
      const haEntityId = dev.ha_entity_id ?? null;
      const haTurnOffOnStop = dev.ha_turn_off_on_stop === true;
      const volumeBounds = ('volume' in dev && dev.volume !== null && dev.volume !== undefined)
        ? new VolumeBounds(dev.volume)
        : new VolumeBounds({});
      const continuous = Array.isArray(dev.schedules)
        ? dev.schedules.map(c => new ContinuousSchedule({
            start: c.start,
            end: c.end,
            queue: c.queue instanceof QueueRef ? c.queue : QueueRef.parse(String(c.queue)),
            shuffle: c.shuffle === true
          }))
        : [];

      // Extras: every key NOT in the modeled set, preserved verbatim.
      const extras = {};
      let hasExtras = false;
      for (const k of Object.keys(dev)) {
        if (!MODELED_DEVICE_KEYS.has(k)) {
          extras[k] = dev[k];
          hasExtras = true;
        }
      }

      return new HubDevice({
        position: new SlotPosition(slotPos),
        color: new SlotColor(dev.color),
        mac: dev.mac || '',
        class: new SlotClass(cls),
        haEntityId,
        haTurnOffOnStop,
        volumeBounds,
        continuousSchedules: continuous,
        extras: hasExtras ? extras : null
      });
    });

    const fires = Array.isArray(doc.scheduled)
      ? doc.scheduled.map((sch, i) => new ScheduledFire({
          id: typeof sch.id === 'string' && sch.id.length > 0 ? sch.id : `fire-${i + 1}`,
          time: sch.time,
          days: new DayPattern(sch.days === undefined ? 'all' : sch.days),
          target: sch.target,
          queue: QueueRef.parse(String(sch.queue)),
          durationMin: typeof sch.duration_min === 'number' ? sch.duration_min : null,
          volumeOverride: typeof sch.volume_override === 'number' ? sch.volume_override : null
        }))
      : [];

    const daysideStation = isPlainObject(doc.dayside_station) ? { ...doc.dayside_station } : null;

    return new HubConfig({
      devices,
      scheduledFires: fires,
      daysideStation
    });
  }

  // -----------------------------------------------------------------------
  // Private — what is there now
  // -----------------------------------------------------------------------

  /**
   * @returns {Promise<{text: string|null, value: object|null}>} nulls: nothing to keep
   * @throws rather than let a file that cannot be understood be overwritten
   * @private
   */
  async #readForSave() {
    let text;
    try {
      text = await readTextFromPathAsync(this.#yamlPath);
    } catch (err) {
      if (err.code === 'ENOENT') return { text: null, value: null };
      throw new InfrastructureError(`not saved: failed to read ${this.#yamlPath}: ${err.message}`, {
        code: 'YAML_READ_FAILED', cause: err.message
      });
    }
    const doc = parseDocument(text);
    if (doc.errors.length > 0) {
      throw new ValidationError(`not saved: malformed YAML in ${this.#yamlPath}: ${doc.errors[0].message}`, {
        code: 'YAML_PARSE_FAILED'
      });
    }
    const value = doc.toJS() ?? null;
    if (value !== null && !isPlainObject(value)) {
      throw new ValidationError(`not saved: YAML root of ${this.#yamlPath} must be a mapping`, {
        code: 'YAML_NOT_MAPPING'
      });
    }
    return { text, value };
  }

  /** The new text: the old one amended, so comments stay. @private */
  #render(before, next) {
    if (before === null) return yaml.dump(next, { sortKeys: false, lineWidth: 1000 });
    try {
      return amendYamlText(before, next, { name: this.#yamlPath, identity: ['id', 'color', 'start'] });
    } catch (err) {
      throw new InfrastructureError(`not saved: ${err.message}`, {
        code: 'YAML_AMEND_FAILED', cause: err.message, path: this.#yamlPath
      });
    }
  }

  // -----------------------------------------------------------------------
  // Private — atomic write
  // -----------------------------------------------------------------------

  /**
   * @param {HubConfig} hubConfig
   * @private
   */
  async #doSave(hubConfig) {
    const current = await this.#readForSave();
    const yamlObj = keepUnmodeled(serializeHubConfig(hubConfig), current.value);
    // Re-run validation on the about-to-be-written form. Catches any drift
    // between domain invariants and YAML schema.
    this.#validate(yamlObj);
    const text = this.#render(current.text, yamlObj);
    const stagingPath = `${this.#yamlPath}.staging.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
    try {
      await writeTextFileStrictAsync(stagingPath, text);
    } catch (err) {
      throw new InfrastructureError(`failed to write staging file: ${err.message}`, {
        code: 'YAML_STAGING_FAILED', cause: err.message, path: stagingPath
      });
    }
    try {
      await renameFileAsync(stagingPath, this.#yamlPath);
    } catch (err) {
      // Clean up the staging file — original file remains intact.
      await deleteFileStrictAsync(stagingPath).catch(() => {});
      throw new InfrastructureError(`failed to rename staging into place: ${err.message}`, {
        code: 'YAML_RENAME_FAILED', cause: err.message, path: this.#yamlPath, stagingPath
      });
    }
    this.#logger.info?.('playback-hub.config.saved', {
      path: this.#yamlPath, deviceCount: hubConfig.devices.length
    });
  }
}

export default YamlHubConfigDatastore;
