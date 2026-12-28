import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MixProvider, useMix } from '../../../audio-mix/browser/public.js';
import { getDeviceId } from '../../../../frontend/src/lib/deviceIdentity.js';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import { useScreenVolume } from '../../../../frontend/src/lib/volume/ScreenVolumeContext.js';
import { ScreenVolumeProvider } from '../providers/ScreenVolumeProvider.jsx';
import { getActionBus } from '../input/ActionBus.js';
import { useStationConfig } from './useStationConfig.js';
import { observeGeometry } from './geometry.js';
import { attachStationInput } from './input.js';
import { createInputTrace } from './inputTrace.js';
import { StationActivity } from './StationActivity.jsx';
import { bindControls } from './controls.js';

const Station = createContext(null);
const empty = {};
export const useStation = () => useContext(Station);
export const useStationOwner = () => useStation() != null;

export function StationApp(props) {
  const parent = useStation();
  if (parent) return typeof props.children === 'function' ? props.children(parent, null) : props.children;
  return <Owner {...props} />;
}

function Owner({ config = empty, rootProps = empty, rootRef, inputHealthyRef, children }) {
  const { kind = 'station', deviceId = null, screen, volume, audio } = config;
  const settings = useStationConfig(kind, deviceId, config);
  const { values } = settings;
  const localRoot = useRef(null);
  const root = rootRef ?? localRoot;
  const [geometry, setGeometry] = useState(null);
  useLayoutEffect(() => observeGeometry(root.current, setGeometry), [root]);

  // Hardware selectors come only from the host's original input declaration.
  const { keyboard_id, gamepad_index } = config.input ?? empty;
  const type = values.input?.type ?? values.input?.types?.[0] ?? (config.input === null ? null : 'keyboard');
  const tap = values.input?.gestures?.tap;
  const input = useMemo(() => type && ({
    type, keyboard_id, gamepad_index, gestures: tap ? { tap } : undefined,
  }), [type, keyboard_id, gamepad_index, tap]);

  // Keep a running adapter (and its held keys) when diagnostics alone change.
  const trace = useRef(null);
  const forwarding = useMemo(() => ({
    begin: (...args) => trace.current?.begin(...args),
    record: (...args) => trace.current?.record(...args),
    repeat: (...args) => trace.current?.repeat(...args),
  }), []);
  useEffect(() => {
    trace.current = createInputTrace({ stationId: kind, appId: kind, enabled: values.diagnostics });
    return () => { trace.current.dispose(); trace.current = null; };
  }, [kind, deviceId, values.diagnostics]);
  useEffect(() => {
    if (inputHealthyRef) inputHealthyRef.current = false;
    if (!input) return;
    let manager;
    try {
      manager = attachStationInput(root.current, getActionBus(), input, forwarding);
    } catch {
      // Screen's independent rescue listener stays armed even on attachment failure.
      return;
    }
    let live = true;
    manager.ready.then(() => {
      if (live && inputHealthyRef) inputHealthyRef.current = manager.adapter?.isHealthy?.() ?? true;
    }).catch(() => { if (live && inputHealthyRef) inputHealthyRef.current = false; });
    return () => {
      live = false;
      if (inputHealthyRef) inputHealthyRef.current = false;
      manager.destroy();
    };
  }, [root, input, forwarding, inputHealthyRef]);

  const content = <Services config={config} geometry={geometry} settings={settings} input={input}>{children}</Services>;
  const props = typeof rootProps === 'function' ? rootProps(values) : rootProps;
  return <div {...props} ref={root} data-station={kind} data-orientation={geometry?.orientation} style={{
    width: '100%', height: '100%', ...props.style,
    '--station-width': geometry && geometry.layout.width + 'px',
    '--station-height': geometry && geometry.layout.height + 'px',
    '--station-visible-width': geometry && geometry.visible.width + 'px',
    '--station-visible-height': geometry && geometry.visible.height + 'px',
    '--station-dpr': geometry?.dpr,
    '--station-safe-top': 'env(safe-area-inset-top, 0px)',
    '--station-safe-bottom': 'env(safe-area-inset-bottom, 0px)',
    '--station-safe-left': 'env(safe-area-inset-left, 0px)',
    '--station-safe-right': 'env(safe-area-inset-right, 0px)',
  }}>
    {/* A domain mix applies master at its own sinks. The generic screen
        bridge would multiply those sources a second time in Player. */}
    {config.deviceMix
      ? <MixProvider {...config.deviceMix} deviceId={deviceId}>{content}</MixProvider>
      : <ScreenVolumeProvider
      deviceId={deviceId} screenId={screen} mixDeclaration={audio?.mix}
      defaultMaster={values.audio?.level ?? volume?.defaultMaster}
      outputCeiling={Math.min(values.audio?.ceiling ?? 1, volume?.outputCeiling ?? 1)}
      curveExponent={volume?.curveExponent} curve={volume?.curve} rangeDb={volume?.rangeDb} fixed={volume?.fixed}
    >{content}</ScreenVolumeProvider>}
  </div>;
}

function Services({ config, geometry, settings, input, children }) {
  const { deviceId, canControl, ports } = config;
  const mix = useScreenVolume();
  const { apply, deviceId: mixDeviceId } = useMix();
  const current = useRef(mix);
  useLayoutEffect(() => { current.current = mix; }, [mix]);
  const [owner, setOwner] = useState(null);
  useLayoutEffect(() => {
    const binding = bindControls({
      deviceId, api: DaysideAPI, canControl,
      mix: {
        get muted() { return current.current.muted; },
        setMaster: value => current.current.setMaster(value),
        toggleMute: () => current.current.toggleMute(),
      },
    });
    setOwner({ deviceId, canControl, binding });
    return () => binding.dispose();
  }, [deviceId, canControl]);
  const binding = owner?.deviceId === deviceId && owner?.canControl === canControl ? owner?.binding : null;
  const { controls: policy, audio } = settings.values;
  const controls = useMemo(() => {
    const available = { ...binding?.ports };
    // Domain stations expose only their own mounted mix. Power continues to
    // require the independent host authorization check in bindControls.
    if (config.deviceMix && typeof deviceId === 'string' && deviceId.trim() && deviceId === mixDeviceId
      && !deviceId.startsWith('browser:') && deviceId !== '.' && deviceId !== '..') {
      const write = async change => {
        if (canControl && canControl() !== true) return 'denied';
        try {
          const ack = await apply({ channel: 'master', ...change }, 'local-touch');
          if (ack.ok) return 'ok';
          return ack.code === 'MIX_LOCKED' ? 'denied' : 'failed';
        } catch { return 'failed'; }
      };
      available.setVolume = level => write({ level: Math.round(level * 100) });
      available.mute = muted => typeof muted === 'boolean' ? write({ muted }) : Promise.resolve('failed');
    }
    Object.assign(available, ports);
    const result = {};
    if (available.power) result.power = available.power;
    if (available.mute && policy?.mute !== false) result.mute = available.mute;
    if (available.setVolume && policy?.volume !== false) {
      result.setVolume = level => Number.isFinite(level)
        ? available.setVolume(Math.max(0, Math.min(audio?.ceiling ?? 1, level)))
        : Promise.resolve('failed');
    }
    return result;
  }, [binding, ports, policy, audio, config.deviceMix, deviceId, mixDeviceId, apply, canControl]);
  const value = { geometry, settings, controls, input };
  // The pending-cast shutdown port is private to the host, never part of useStation().
  return <Station.Provider value={value}>
    <StationActivity ownerId={deviceId ?? (config.browserActivity ? getDeviceId() : null)}
      enabled={config.publishState} source={config.source} local={config.local}>
      {typeof children === 'function' ? children(value, binding) : children}
    </StationActivity>
  </Station.Provider>;
}
