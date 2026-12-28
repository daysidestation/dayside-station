import React from 'react';
import { DeviceCommandReceiver } from '../../../../../../__capabilities/screen-host/browser/commands.mjs';
import { useFitnessCastReceiverOptions } from './useFitnessCastReceiver.js';

/**
 * The fitness kiosk's one mount for being controlled from a phone: its command receiver (the words of its handler
 * table, announced) and its device-state publisher together, so "online" and "controllable" cannot diverge. With
 * no `deviceId` it mounts nothing.
 */
export function FitnessCastReceiver({ deviceId, onPlay, onHome }) {
  return <DeviceCommandReceiver appId="fitness" label="Fitness" {...useFitnessCastReceiverOptions({ deviceId, onPlay, onHome })} />;
}

export default FitnessCastReceiver;
