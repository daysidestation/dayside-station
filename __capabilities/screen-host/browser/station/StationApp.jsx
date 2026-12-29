import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MixProvider, useMix } from '../../../audio-mix/browser/public.js';
import { getDeviceId } from '../../../../frontend/src/lib/deviceIdentity.js';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import { ScreenVolumeProvider } from '../providers/ScreenVolumeProvider.jsx';
import { getActionBus } from '../input/ActionBus.js';
import { useStationConnection } from './useStationConnection.js';
import { useStationHealth } from './useStationHealth.js';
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

function Owner({
  config = empty, kind = config.kind ?? 'station', deviceId = config.deviceId ?? null,
  rootProps = empty, rootRef, inputHealthyRef, children,
}) {
  const { screen, volume, audio } = config;
  const settings = useStationConfig(kind, deviceId, config);
  const { values } = settings;
  const localRoot = useRef(null);
  const root = rootRef ?? localRoot;
  const [bounds, setGeometry] = useState(null);
  useLayoutEffect(() => observeGeometry(root.current, setGeometry), [root]);

  const { width, height } = values.resolution ?? empty;
  const geometry = useMemo(() => {
    if (!bounds) return null;
    const scale = width && height && bounds.layout.width && bounds.layout.height
      ? Math.min(bounds.layout.width / width, bounds.layout.height / height) : 1;
    return { ...bounds, scale };
  }, [bounds, width, height]);

  // Hardware selectors come only from the host's original input declaration.
  const { keyboard_id, gamepad_index } = config.input ?? empty;
  // Stable across equivalent config refreshes, including diagnostics changes.
  const typeList = values.input?.types?.join(',') ?? values.input?.type ?? (config.input === null ? '' : 'keyboard');
  const tap = values.input?.gestures?.tap;
  const input = useMemo(() => {
    if (!typeList) return null;
    const types = [...new Set(typeList.split(','))];
    return { type: types[0], types, keyboard_id, gamepad_index, gestures: tap ? { tap } : undefined };
  }, [typeList, keyboard_id, gamepad_index, tap]);
  const [attachment, setAttachment] = useState(null);
  const inputHealth = !input ? 'disabled' : attachment?.input === input ? attachment.status : 'pending';

  // Keep a running adapter (and its held keys) when diagnostics alone change.
  const trace = useRef(null);
  const forwarding = useMemo(() => ({
    begin: (...args) => trace.current?.begin(...args),
    record: (...args) => trace.current?.record(...args),
    repeat: (...args) => trace.current?.repeat(...args),
  }), []);
  useEffect(() => {
    trace.current = createInputTrace({ stationId: kind, appId: kind, deviceId, enabled: values.diagnostics });
    return () => { trace.current.dispose(); trace.current = null; };
  }, [kind, deviceId, values.diagnostics]);
  useEffect(() => {
    if (inputHealthyRef) inputHealthyRef.current = false;
    setAttachment(null);
    if (!input) return;
    let manager;
    try {
      manager = attachStationInput(root.current, getActionBus(), input, forwarding);
    } catch {
      // Screen's independent rescue listener stays armed even on attachment failure.
      setAttachment({ input, status: 'failed' });
      return;
    }
    let live = true;
    manager.ready.then(() => {
      if (!live) return;
      const healthy = manager.isHealthy?.() ?? manager.adapter?.isHealthy?.() ?? true;
      if (inputHealthyRef) inputHealthyRef.current = healthy;
      setAttachment({ input, status: healthy ? 'ready' : 'failed' });
    }).catch(() => {
      if (live) setAttachment({ input, status: 'failed' });
    });
    return () => {
      live = false;
      if (inputHealthyRef) inputHealthyRef.current = false;
      manager.destroy();
    };
  }, [root, input, forwarding, inputHealthyRef]);

  useStationHealth({ kind, deviceId, geometry, input, inputHealth, enabled: values.diagnostics });

  const masterPolicy = useMemo(() => ({
    defaultLevel: values.audio?.level,
    defaultMuted: values.audio?.mute,
    ceiling: values.audio?.ceiling,
    volume: values.controls?.volume,
    mute: values.controls?.mute,
  }), [values.audio, values.controls]);
  const content = <Services kind={kind} config={config} deviceId={deviceId} geometry={geometry}
    settings={settings} input={input} inputHealth={inputHealth}>{children}</Services>;
  const props = typeof rootProps === 'function' ? rootProps(values) : rootProps;
  return <div {...props} ref={root} data-station={kind} data-orientation={geometry?.orientation} style={{
    width: '100%', height: '100%', ...props.style,
    '--station-width': geometry && geometry.layout.width + 'px',
    '--station-height': geometry && geometry.layout.height + 'px',
    '--station-visible-width': geometry && geometry.visible.width + 'px',
    '--station-visible-height': geometry && geometry.visible.height + 'px',
    '--station-scale': geometry?.scale,
    '--station-dpr': geometry?.dpr,
    '--station-safe-top': 'env(safe-area-inset-top, 0px)',
    '--station-safe-bottom': 'env(safe-area-inset-bottom, 0px)',
    '--station-safe-left': 'env(safe-area-inset-left, 0px)',
    '--station-safe-right': 'env(safe-area-inset-right, 0px)',
  }}>
    {/* A domain mix applies master at its own sinks. The generic screen
        bridge would multiply those sources a second time in Player. */}
    {config.deviceMix
      ? <MixProvider {...config.deviceMix} masterPolicy={masterPolicy} deviceId={deviceId}>{content}</MixProvider>
      : <ScreenVolumeProvider
      masterPolicy={masterPolicy} deviceId={deviceId} screenId={screen} mixDeclaration={audio?.mix}
      defaultMaster={volume?.defaultMaster}
      outputCeiling={volume?.outputCeiling}
      curveExponent={volume?.curveExponent} curve={volume?.curve} rangeDb={volume?.rangeDb} fixed={volume?.fixed}
    >{content}</ScreenVolumeProvider>}
  </div>;
}

function Services({ kind, config, deviceId, geometry, settings, input, inputHealth, children }) {
  const { canControl, ports } = config;
  const { apply, deviceId: mixDeviceId } = useMix();
  const domain = Boolean(config.deviceMix);
  const [owner, setOwner] = useState(null);
  useLayoutEffect(() => {
    const binding = bindControls({
      deviceId, api: DaysideAPI, canControl,
      mix: { apply, deviceId: mixDeviceId, domain },
    });
    setOwner({ deviceId, canControl, binding });
    return () => binding.dispose();
  }, [deviceId, canControl, apply, mixDeviceId, domain]);
  const binding = owner?.deviceId === deviceId && owner?.canControl === canControl ? owner?.binding : null;
  const { controls: policy, audio } = settings.values;
  const controls = useMemo(() => {
    const available = { ...binding?.ports };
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
  }, [binding, ports, policy, audio]);
  const connection = useStationConnection();
  useEffect(() => getActionBus().subscribe('display:volume', payload => {
    const command = payload?.command;
    if (command === 'mute_toggle' && policy?.mute !== false) {
      void apply({ channel: 'master', toggleMute: true }, 'local-key');
    } else if ((command === '+1' || command === '-1') && policy?.volume !== false) {
      void apply({ channel: 'master', step: Number(command) }, 'local-key');
    }
  }), [apply, policy?.volume, policy?.mute]);
  const value = { kind, deviceId, connection, geometry, settings, controls, input, inputHealth };
  // The pending-cast shutdown port is private to the host, never part of useStation().
  return <Station.Provider value={value}>
    <StationActivity ownerId={deviceId ?? (config.browserActivity ? getDeviceId() : null)}
      enabled={config.publishState} source={config.source} local={config.local}>
      {typeof children === 'function' ? children(value, binding) : children}
    </StationActivity>
  </Station.Provider>;
}
