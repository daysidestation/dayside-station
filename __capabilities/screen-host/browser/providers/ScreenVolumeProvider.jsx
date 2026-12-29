/**
 * ScreenVolumeProvider — a shim over the audio mix (plan Task 11).
 *
 * The screen's Master now lives in its Device Mix on the server (one 0–100
 * level on the household curve, shared with the phone and the toast). This
 * provider mounts the screen's `MixProvider` and keeps the old
 * `ScreenVolumeContext` shape for the code that still reads it until each
 * source binds to the mix itself:
 *
 *   master          Master level / 100 (0 while muted)
 *   effectiveMaster getChannelGain('master') × fade (the curve is the mix's)
 *   setMaster(x)    Master := snapped x·100, origin local-touch (no toast)
 *   step(delta)     one grid step in delta's direction, origin local-key (toast)
 *   toggleMute()    origin local-key (toast)
 *   stepSize        0.05 (one grid step)
 *   fade / setFade  the sleep timer's transient multiplier (the mix store's fade)
 *
 * The old `volume:` props are read only to carry a screen's loudness over:
 * the browser's stored `screen-volume-<screenId>` (through its own legacy
 * curve) is imported once with origin `migration`, and is the starting level
 * until the server answers. `fixed` locks Master here (at 100) whatever the
 * server reports: its loudness is the hardware's.
 */
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import {
  ScreenVolumeContext,
  _publishMasterState,
} from '../../../../frontend/src/lib/volume/ScreenVolumeContext.js';
import { MixProvider, useMix, getMixStore } from '../../../audio-mix/browser/public.js';
import { channelGain } from '../../../../shared/contracts/audio-mix/gainResolver.mjs';
import { normalizeMixDeclaration } from '../../../../shared/contracts/audio-mix/assetMap.mjs';
import { legacyMasterLevel } from '../../../../shared/contracts/audio-mix/legacyCurves.mjs';
import { snapLevel, DEFAULT_STEP } from '../../../../shared/contracts/audio-mix/levels.mjs';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'ScreenVolumeProvider' });
  return _logger;
}

const clampUnit = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
};

/** The browser's legacy stored master, or null. */
function readStored(storageKey) {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Number.isFinite(Number(parsed?.master)) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * A stored legacy master as a Master setting with the same loudness. A
 * stored 0 was the old mute: it imports muted at the screen's default level,
 * so unmuting gives something audible.
 */
export function legacyScreenMaster(stored, volumeConfig = {}) {
  if (!stored) return null;
  if (Number(stored.master) <= 0) {
    return { level: legacyMasterLevel({ master: volumeConfig.defaultMaster }, volumeConfig).level, muted: true };
  }
  return legacyMasterLevel(stored, volumeConfig);
}

const SCREEN_DEFAULT_DECLARATION = Object.freeze({ channels: [] });

function ScreenVolumeBridge({ children }) {
  const { view, apply } = useMix();
  const store = getMixStore();
  const fade = useSyncExternalStore(store.subscribe, store.getFade, store.getFade);

  const setting = view?.channels?.master;
  const level = Number.isFinite(setting?.level) ? setting.level : 100;
  const muted = Boolean(setting?.muted) || level === 0;
  const master = muted ? 0 : level / 100;
  const effectiveMaster = channelGain(view, 'master') * fade;

  useEffect(() => {
    _publishMasterState(master, effectiveMaster, muted);
  }, [master, effectiveMaster, muted]);

  // Say where the dial is when it moves: "the volume keys did nothing" is
  // answered by whether Master moved at all (atCeiling: a press at 100 is a no-op).
  const prevRef = useRef(null);
  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = { level, muted };
    const shape = { level, muted, effectiveMaster: Number(effectiveMaster.toFixed(3)), atCeiling: level >= 100, atFloor: level <= 0 };
    if (prev === null) { logger().info('master-initialised', shape); return; }
    if (prev.level === level && prev.muted === muted) return;
    logger().info('master-changed', { ...shape, from: prev.level });
  }, [level, muted, effectiveMaster]);

  const setMaster = useCallback((next) => {
    void apply({ channel: 'master', level: snapLevel(clampUnit(next) * 100) }, 'local-touch');
  }, [apply]);

  const step = useCallback((delta) => {
    const sign = Math.sign(Number(delta) || 0);
    if (!sign) return;
    void apply({ channel: 'master', step: sign }, 'local-key');
  }, [apply]);

  const toggleMute = useCallback(() => {
    void apply({ channel: 'master', toggleMute: true }, 'local-key');
  }, [apply]);

  const setFade = useCallback((next) => store.setFade(next), [store]);

  const value = useMemo(
    () => ({ master, effectiveMaster, muted, setMaster, step, toggleMute, stepSize: DEFAULT_STEP / 100, fade, setFade }),
    [master, effectiveMaster, muted, setMaster, step, toggleMute, fade, setFade],
  );

  return (
    <ScreenVolumeContext.Provider value={value}>
      {children}
    </ScreenVolumeContext.Provider>
  );
}

/**
 * @param {object} props
 * @param {string|null} [props.deviceId]  the screen's device id (config.websocket.guardrails.device);
 *   none = a local-only mix cached in this browser
 * @param {string|null} [props.screenId]
 * @param {object|null} [props.mixDeclaration]  the screen YAML's `audio.mix`
 * @param {string} [props.storageKey]  legacy stored master key (default `screen-volume-<screenId>`)
 * @param {number} [props.defaultMaster] @param {number} [props.outputCeiling] @param {number} [props.curveExponent]
 * @param {Array} [props.curve] @param {number} [props.rangeDb]  legacy dial, read for the import only
 * @param {boolean} [props.fixed]  Master locked at 100 (hardware owns loudness)
 */
export function ScreenVolumeProvider({
  children,
  deviceId = null,
  screenId = null,
  mixDeclaration = null,
  storageKey = null,
  defaultMaster = 0.5,
  outputCeiling = 1,
  curveExponent = 1,
  curve = null,
  rangeDb = null,
  fixed = false,
  masterPolicy = null,
}) {
  const key = storageKey ?? (screenId ? `screen-volume-${screenId}` : 'screen-volume');
  const volumeConfig = useMemo(
    () => ({ defaultMaster, outputCeiling, curveExponent, curve, rangeDb, fixed: Boolean(fixed) }),
    [defaultMaster, outputCeiling, curveExponent, curve, rangeDb, fixed],
  );

  const declaration = useMemo(() => {
    const decl = normalizeMixDeclaration(mixDeclaration, SCREEN_DEFAULT_DECLARATION);
    if (decl.errors.length) logger().warn('audio-mix.declaration-errors', { screenId, errors: decl.errors });
    return decl;
  }, [mixDeclaration, screenId]);

  // Before the server answers: the browser's own stored level, else the screen's default.
  const { defaults, storedMaster } = useMemo(() => {
    const stored = legacyScreenMaster(readStored(key), volumeConfig);
    return {
      defaults: { master: (stored ?? legacyMasterLevel({ master: defaultMaster }, volumeConfig)).level },
      storedMaster: stored,
    };
  }, [key, volumeConfig, defaultMaster]);

  // Once, when the server's mix is not yet migrated: this browser's stored master.
  // Nothing stored = nothing to import (the device's config defaults stand).
  const legacyImport = useCallback(() => {
    const master = legacyScreenMaster(readStored(key), volumeConfig);
    return { channels: master ? { master } : {} };
  }, [key, volumeConfig]);

  const locks = useMemo(() => (fixed ? ['master'] : null), [fixed]);

  return (
    <MixProvider
      deviceId={deviceId || null}
      app={deviceId ? 'screen' : `screen:${screenId ?? 'default'}`}
      declaration={declaration}
      legacyImport={legacyImport}
      defaults={defaults}
      masterPolicy={masterPolicy}
      storedMaster={storedMaster}
      locks={locks}
    >
      <ScreenVolumeBridge>{children}</ScreenVolumeBridge>
    </MixProvider>
  );
}

export default ScreenVolumeProvider;
