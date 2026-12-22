import React, { useMemo } from 'react';
import { getActionBus } from '../../../../__capabilities/screen-host/browser/input.mjs';
import { useScreenCommands } from '../../../../__capabilities/screen-host/browser/commands.mjs';
import { ScreenSessionPublishers } from './ScreenSessionPublishers.jsx';

/**
 * ScreenCommandReceiver: the screen framework's one mount for being controlled from a phone. It hears the screen's
 * commands (useScreenCommands, on exact topics) and publishes what answers them: acks and handler presence
 * (`commands: true`) and device state (`publishState: true`). One component, one device id, so "online" and
 * "controllable" cannot diverge; with no device id it renders and sends nothing, and hears nothing.
 *
 * Renderless.
 */
export function ScreenCommandReceiver({ wsConfig, screenId, controls, source }) {
  const bus = useMemo(() => getActionBus(), []);
  useScreenCommands(wsConfig, bus, screenId, controls);
  return <ScreenSessionPublishers wsConfig={wsConfig} screenId={screenId} source={source} />;
}

export default ScreenCommandReceiver;
