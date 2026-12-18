/**
 * Wires the BLE device watch: the garage bridge's `ble_device_status` frames
 * from the bus, the household fitness config, a logger and a check interval.
 *
 * The bridge's frames come in as client messages with `source: 'fitness'`;
 * ClientIngressService hands them to `publishFitness`, which broadcasts on the
 * `fitness` topic, and WebSocketEventBus.broadcast publishes to internal
 * `subscribe('fitness')` handlers before it sends to sockets.
 */
import { createBleDeviceWatch } from '../application/BleDeviceWatch.mjs';

export const CHECK_EVERY_MS = 15_000;

export async function registerFitnessBleWatchRuntime({ configService, rootLogger, eventBus, timers = globalThis, now = Date.now }) {
  const logger = rootLogger.child({ module: 'fitness-ble-watch' });
  const watch = createBleDeviceWatch({
    getEquipment: () => configService.getHouseholdAppConfig(null, 'fitness')?.equipment || [],
  });

  const unsubscribe = eventBus.subscribe('fitness', (message) => {
    // Only the bridge's own reports: the simulator also publishes on this topic.
    if (message?.type !== 'ble_device_status' || message?.source !== 'fitness') return;
    watch.observe(message, now());
  });

  const timer = timers.setInterval(() => {
    let entries = [];
    try {
      entries = watch.check(now());
    } catch (err) {
      try { logger.error?.('fitness.ble.watch_check_failed', { error: err?.message }); } catch { /* the next check tries again */ }
      return;
    }
    for (const { level, event, data } of entries) {
      try { logger[level]?.(event, data); } catch { /* a failing log sink must not stop the watch */ }
    }
  }, CHECK_EVERY_MS);
  timer?.unref?.();

  return {
    stop: () => {
      timers.clearInterval(timer);
      unsubscribe?.();
    },
  };
}
