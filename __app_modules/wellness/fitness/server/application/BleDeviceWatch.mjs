/**
 * Watches the garage bridge's `ble_device_status` reports against the fitness
 * config, and says when a configured BLE device (ball, rope) has gone
 * unwatched or the bridge has stopped reporting (2026-12-18).
 *
 * Pure: no logger and no timers. `observe(frame, now)` takes each report with
 * the server's receive time; `check(now)` returns `{ level, event, data }[]`
 * for the caller to log. Every time is the server's own clock: the frame's
 * `at` comes from the bridge's clock and is never compared.
 *
 * Each warning is raised once per episode and closed with one `info`.
 */

export const BRIDGE_SILENT_MS = 90_000;
export const DEVICE_UNWATCHED_MS = 60_000;

const BAD_STATES = new Set(['missing', 'not-watched', 'stuck', 'restarting']);

function expectedIdsFrom(equipment) {
  const ids = new Set();
  for (const item of Array.isArray(equipment) ? equipment : []) {
    if (item?.ble && item.id) ids.add(String(item.id));
  }
  return ids;
}

export function createBleDeviceWatch({ getEquipment }) {
  let expected = new Set();
  let lastFrameAt = null;
  let lastFrame = null;
  let bridgeWarned = false;
  let bridgeBackAfterMs = null;
  const badSince = new Map(); // equipmentId -> receive time of the first bad report in this run
  const warned = new Map(); // equipmentId -> badSince at the time of the warning

  // Keep the last good config read: a failed read must not make every device "unexpected".
  function refreshExpected() {
    try {
      expected = expectedIdsFrom(getEquipment());
    } catch {
      /* keep the previous list */
    }
    return expected;
  }

  function stateOf(id) {
    const device = (lastFrame?.devices || []).find((d) => d?.equipmentId === id);
    return device ? device.state : 'missing';
  }

  function observe(frame, now) {
    if (frame?.type !== 'ble_device_status') return;
    if (lastFrameAt != null && now - lastFrameAt >= BRIDGE_SILENT_MS) {
      // After a gap, earlier reports say nothing about the device now: start each clock again.
      badSince.clear();
      if (bridgeWarned) bridgeBackAfterMs = now - lastFrameAt;
    }
    lastFrameAt = now;
    lastFrame = frame;
    const ids = refreshExpected();
    for (const id of [...badSince.keys()]) if (!ids.has(id)) badSince.delete(id);
    for (const id of ids) {
      if (BAD_STATES.has(stateOf(id))) {
        if (!badSince.has(id)) badSince.set(id, now);
      } else {
        badSince.delete(id);
      }
    }
  }

  function check(now) {
    const out = [];
    if (lastFrameAt == null) return out; // nothing heard since boot: no claim either way

    if (bridgeBackAfterMs != null) {
      out.push({ level: 'info', event: 'fitness.ble.bridge_back', data: { silentMs: bridgeBackAfterMs } });
      bridgeWarned = false;
      bridgeBackAfterMs = null;
    }

    const ids = refreshExpected();
    // A device dropped from config stops being watched now, not at the next frame.
    for (const id of [...badSince.keys()]) if (!ids.has(id)) badSince.delete(id);
    for (const [id, since] of [...warned]) {
      if (!ids.has(id)) {
        out.push({ level: 'info', event: 'fitness.ble.device_watched_again', data: { equipmentId: id, afterMs: now - since, reason: 'removed-from-config' } });
        warned.delete(id);
      } else if (!badSince.has(id)) {
        out.push({ level: 'info', event: 'fitness.ble.device_watched_again', data: { equipmentId: id, afterMs: now - since } });
        warned.delete(id);
      }
    }

    const silentMs = now - lastFrameAt;
    if (silentMs >= BRIDGE_SILENT_MS) {
      // The silence warning covers every device: the last report is too old to judge them by.
      if (!bridgeWarned) {
        out.push({ level: 'warn', event: 'fitness.ble.bridge_silent', data: { silentMs } });
        bridgeWarned = true;
      }
      return out;
    }

    for (const [id, since] of badSince) {
      if (warned.has(id) || now - since < DEVICE_UNWATCHED_MS) continue;
      out.push({
        level: 'warn',
        event: 'fitness.ble.device_unwatched',
        data: {
          equipmentId: id,
          state: stateOf(id),
          forMs: now - since,
          configSource: lastFrame?.configSource ?? null,
          configPending: !!lastFrame?.configPending,
        },
      });
      warned.set(id, since);
    }
    return out;
  }

  return { observe, check };
}
