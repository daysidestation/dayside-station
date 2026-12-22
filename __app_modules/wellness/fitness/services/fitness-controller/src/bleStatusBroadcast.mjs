// Every few seconds the bridge says what it is doing about each configured
// BLE device, so the screen and the server can tell "the ball is asleep"
// from "the bridge is not watching the ball" (2026-12-18).
export const BLE_STATUS_INTERVAL_MS = 5_000;

export function buildBleStatusFrame({ ble, configPending, now = Date.now }) {
  return {
    topic: 'fitness', source: 'fitness', type: 'ble_device_status', at: new Date(now()).toISOString(),
    configSource: ble.deviceSource ?? 'none', configPending: !!configPending(), devices: ble.getDeviceStatuses(),
  };
}

/** Send one frame now and one per interval; returns a function that stops it. */
export function startBleStatusBroadcast({ send, ble, configPending, intervalMs = BLE_STATUS_INTERVAL_MS, timers = globalThis, now = Date.now }) {
  const emit = () => { try { send(buildBleStatusFrame({ ble, configPending, now })); } catch { /* next tick tries again */ } };
  emit();
  const timer = timers.setInterval(emit, intervalMs);
  timer?.unref?.();
  return () => timers.clearInterval(timer);
}

/**
 * Writes a status frame to the bridge's socket with this boot's id. The frame
 * is a report about the sensors, not a sample, so it stays out of
 * broadcastFitnessData: it never advances sourceSeq or the data-path health
 * the kiosk uses to judge a stalled sensor feed. Dropped while the socket is down.
 */
export function createBleStatusSender({ getSocket, openState, bootId }) {
  return function sendBleStatus(frame) {
    const socket = getSocket();
    if (!socket || socket.readyState !== openState) return;
    socket.send(JSON.stringify({ ...frame, bootId }));
  };
}
