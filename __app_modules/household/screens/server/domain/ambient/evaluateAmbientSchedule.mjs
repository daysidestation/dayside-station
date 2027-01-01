// Pure reconciliation of the legacy ambient windows. Given today's windows, the
// current local time parts, persisted state, per-device idle booleans and the
// scene each device currently reports, return the actions to take and the next
// state. No I/O, no clock, no logging.
//
// Action types: 'load' | 'powerOff' | 'skip' | 'release' | 'none'.
//
// Ownership is kept per device: `state.owned[device] = { key, preset, display,
// startedAt }`. A window may power a device off only while that device still
// reports the scene this schedule loaded there. `sceneByDevice[device]` is the
// scene from a fresh presence report, or null when there is none (expired
// presence, or a client that reports no scene); null never permits a power-off.

/** Ownership as a per-device map. Also reads the older single-record shape. */
function ownedByDevice(owned) {
  if (!owned || typeof owned !== 'object') return {};
  if (typeof owned.key === 'string') {
    return owned.device ? { [owned.device]: { ...owned } } : {};
  }
  return Object.fromEntries(Object.entries(owned).filter(([, o]) => o?.key).map(([device, o]) => [device, { ...o }]));
}

const displayOf = (own) => own.display ?? `art:${own.preset}`;

/** True when the device shows the scene this schedule loaded for `own`. */
function showsOwnSession(scene, own) {
  return !!scene && (scene.kind === 'art' || scene.kind === 'active') && scene.ref === displayOf(own);
}

export function evaluateAmbientSchedule({ windows, now, state, idleByDevice, sceneByDevice = {}, firstTick }) {
  const actions = [];

  // Next state keeps only today's handled map (prunes prior days).
  const today = { ...((state.handled && state.handled[now.dateStr]) || {}) };
  const owned = ownedByDevice(state.owned);
  const next = { owned, handled: { [now.dateStr]: today } };

  // A device that reports some other scene is no longer ours, from this tick
  // on: putting the same preset back by hand later does not restore ownership.
  for (const [device, own] of Object.entries(owned)) {
    const scene = sceneByDevice[device];
    if (scene && !showsOwnSession(scene, own)) {
      actions.push({ type: 'release', key: own.key, device, reason: 'session-replaced' });
      delete owned[device];
    }
  }

  for (const w of windows) {
    if (!w.days.includes(now.dow)) continue;
    const h = { ...(today[w.key] || { startHandled: false, endHandled: false }) };

    // START edge.
    if (now.minutes >= w.startMin && !h.startHandled) {
      h.startHandled = true;
      if (firstTick) {
        // Boot catch-up: the start already passed before we were watching. Never
        // act retroactively (no surprise power-on after a restart).
        actions.push({ type: 'skip', reason: 'boot-catchup', key: w.key, device: w.device });
      } else if (now.minutes >= w.endMin) {
        // Ticks were missed and the window is already over. Starting it now
        // would wake the screen only to turn it off.
        actions.push({ type: 'skip', reason: 'window-ended', key: w.key, device: w.device });
      } else if (owned[w.device]?.key === w.key && showsOwnSession(sceneByDevice[w.device], owned[w.device])) {
        // A restored ownership record can outlive its handled-day entry.
        // The intended scene is still running. Only record the start edge.
        actions.push({ type: 'skip', reason: 'already-showing', key: w.key, device: w.device });
      } else if (idleByDevice[w.device]) {
        const display = `art:${w.preset}`;
        actions.push({ type: 'load', key: w.key, device: w.device, display, preset: w.preset });
        owned[w.device] = { key: w.key, preset: w.preset, display, startedAt: now.iso };
      } else {
        actions.push({ type: 'skip', reason: 'active-content', key: w.key, device: w.device });
      }
    }

    // END edge.
    if (now.minutes >= w.endMin && !h.endHandled) {
      h.endHandled = true;
      const own = owned[w.device];
      if (own && own.key === w.key) {
        if (!showsOwnSession(sceneByDevice[w.device], own)) {
          actions.push({ type: 'release', key: w.key, device: w.device, reason: 'session-unverified' });
        } else if (idleByDevice[w.device]) {
          actions.push({ type: 'powerOff', key: w.key, device: w.device });
        } else {
          actions.push({ type: 'release', key: w.key, device: w.device, reason: 'active-at-end' });
        }
        delete owned[w.device];
      } else {
        actions.push({ type: 'none', key: w.key, device: w.device });
      }
    }

    today[w.key] = h;
  }

  return { actions, state: next };
}

export default evaluateAmbientSchedule;
