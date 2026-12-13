/**
 * PianoLinkRecoveryPolicy — what to do about a one-way piano MIDI link (notes reach
 * the tablet, nothing the tablet sends reaches the piano) given what the bridge
 * supervisor saw this tick. Pure: no I/O, the caller supplies `now`.
 *
 * Why (2026-12-09): OUT stayed dead for about an hour. The tablet's own doctor
 * exhausted its Bluetooth rungs and then blamed the piano; the push said "one-way"
 * and nothing else happened. What brought it back, by hand: the tablet Bluetooth
 * radio off and on with a MIDI reconnect. Before that, a reboot of the MIDI adapter
 * (a Jamcorder) left the piano silent on USB until the piano was power-cycled.
 *
 * The ladder escalates from the tablet outward, and names actions, not devices:
 *
 *   1 linkCycle        the tablet's Bluetooth radio off/on, then a MIDI reconnect
 *   2 adapterReset     whatever resets this MIDI adapter (a Jamcorder reboots over
 *                      its REST API); skipped when the adapter cannot reset itself
 *   3 instrumentPower  the instrument's smart plug off/on, which also re-enumerates
 *                      the instrument on the adapter's USB port; skipped without a plug
 *
 * A silent piano (the tablet's doctor verdict `piano-silent`: the adapter counts the tablet's
 * writes going out on USB and nothing coming in) is the one case where only rung 3 helps:
 * the piano's USB output is stuck, and a Bluetooth cycle changes nothing. Rebooting the
 * adapter is what silences the piano in the first place (2026-12-12). The ladder jumps
 * straight to instrumentPower, within its usual caps and idle wait, and never runs
 * linkCycle or adapterReset for it.
 *
 * Before any rung, while the link is down, the supervisor checks the tablet points MIDI
 * at the device the device file names (and has it on); if not, it puts that back and
 * starts the ladder fresh. That is not a rung: it is never disruptive, and it runs even
 * while the ladder has given up.
 *
 * Each rung is judged by a fresh echo of a probe note. Rungs 2 and 3 are disruptive
 * and wait for an idle instrument for as long as it takes: with OUT dead the piano
 * still sounds from its own keys, so a lesson in progress loses less than a reboot
 * and a power cut under the child's hands (2026-12-09).
 *
 * @module learning/piano/server/application/services/PianoLinkRecoveryPolicy
 */

export const LINK_LADDER = Object.freeze([
  Object.freeze({ rung: 1, action: 'linkCycle', settleMs: 4_000, checkAfterMs: 45_000, disruptive: false }),
  // The Jamcorder answers its API again ~15 s after a reboot and re-advertises BLE
  // shortly after; the tablet reconnects on its own once it does.
  Object.freeze({ rung: 2, action: 'adapterReset', checkAfterMs: 90_000, disruptive: true }),
  Object.freeze({ rung: 3, action: 'instrumentPower', offMs: 10_000, checkAfterMs: 90_000, disruptive: true }),
]);

export const LINK_POLICY_DEFAULTS = Object.freeze({
  debounceTicks: 2,
  healthyResetMs: 10 * 60_000,
  // A whole ladder that failed tries again after this. An hour left the piano
  // without MIDI for most of an evening (2026-12-09).
  giveUpBackoffMs: 20 * 60_000,
  maxAdapterResetsPerHour: 2,
  maxPowerCyclesPerHour: 2,
  /** How long a disruptive rung may wait for an idle instrument before it runs anyway. Never, by default. */
  maxBusyWaitMs: Infinity,
  adapterResetAvailable: false,
  powerCycleAvailable: false,
});

const HOUR_MS = 60 * 60_000;
const NONE = Object.freeze({ type: 'none' });

function withDefaults(options = {}) {
  const out = { ...LINK_POLICY_DEFAULTS };
  for (const [k, v] of Object.entries(options)) if (v !== undefined && v !== null) out[k] = v;
  return out;
}

export function initialLinkEpisode() {
  return {
    phase: 'ok', downTicks: 0, droppedAt: null, rung: 0, checkAt: 0, lastAction: null,
    healthySince: null, adapterResets: [], powerCycles: [], gaveUpAt: null, alerted: false, busySince: null,
  };
}

export function linkPublicState(episode) {
  if (episode.phase === 'ok') return 'ok';
  return episode.alerted ? 'needs-help' : 'recovering';
}

/**
 * @param {Object} episode
 * @param {{outVerified: boolean|null, pianoPower: 'on'|'off'|'unknown', bridgeUp: boolean, busy: boolean, silent?: boolean}} observation
 *   outVerified: the latest echo verdict (true = the instrument answered)
 *   busy: someone is playing, or the app is playing a take
 *   silent: the tablet's doctor says the piano takes writes and sends nothing (`piano-silent`)
 * @param {number} now
 * @param {Object} [options]
 */
export function decideLink(episode, observation, now, options) {
  const cfg = withDefaults(options);
  const ep = {
    ...episode,
    adapterResets: episode.adapterResets.filter((t) => now - t < HOUR_MS),
    powerCycles: episode.powerCycles.filter((t) => now - t < HOUR_MS),
  };
  const { outVerified, pianoPower, bridgeUp, busy } = observation;
  const silent = observation.silent === true;

  // Bridge down is the down episode's problem; an unknown verdict is no reading.
  if (!bridgeUp || typeof outVerified !== 'boolean') return { episode: ep, action: NONE };

  if (outVerified) {
    if (ep.phase !== 'ok') {
      return {
        episode: {
          ...ep, phase: 'ok', downTicks: 0, checkAt: 0, lastAction: null,
          healthySince: now, gaveUpAt: null, alerted: false, busySince: null,
        },
        action: {
          type: 'recovered', rung: ep.rung, alerted: ep.alerted,
          durationMs: ep.droppedAt == null ? null : now - ep.droppedAt,
        },
      };
    }
    const healthySince = ep.healthySince ?? now;
    const rung = ep.rung > 0 && now - healthySince >= cfg.healthyResetMs ? 0 : ep.rung;
    return { episode: { ...ep, downTicks: 0, healthySince, rung }, action: NONE };
  }

  // Our own power cycle reads as "instrument off": wait for its check.
  const waitingOnPower = ep.phase === 'recovering' && ep.lastAction === 'instrumentPower';
  if (waitingOnPower && now < ep.checkAt) return { episode: ep, action: NONE };

  // An instrument that is off never echoes; that is every night, not a fault.
  if (pianoPower !== 'on') {
    if (waitingOnPower && pianoPower === 'off') return giveUp(ep, now, 'instrument-stayed-off');
    if (ep.phase === 'recovering') {
      return {
        episode: { ...ep, phase: 'ok', downTicks: 0, checkAt: 0, lastAction: null, healthySince: null, rung: 0, busySince: null },
        action: { type: 'ended', rung: ep.rung, reason: pianoPower === 'off' ? 'instrument-off' : 'power-unknown' },
      };
    }
    return { episode: { ...ep, downTicks: 0, healthySince: null }, action: NONE };
  }

  if (ep.phase === 'ok') {
    const downTicks = ep.downTicks + 1;
    if (downTicks < cfg.debounceTicks) return { episode: { ...ep, downTicks, healthySince: null }, action: NONE };
    return nextRung({ ...ep, downTicks, healthySince: null, phase: 'recovering', droppedAt: now }, busy, now, cfg, true, silent);
  }
  if (ep.phase === 'recovering') {
    if (now < ep.checkAt) return { episode: ep, action: NONE };
    return nextRung(ep, busy, now, cfg, false, silent);
  }
  // needs-help: stay quiet for the backoff, then try the whole ladder again.
  if (now - ep.gaveUpAt >= cfg.giveUpBackoffMs) {
    return nextRung({ ...ep, phase: 'recovering', rung: 0 }, busy, now, cfg, false, silent);
  }
  return { episode: ep, action: NONE };
}

function nextRung(ep, busy, now, cfg, opened, silent = false) {
  const skipped = [];
  for (let r = ep.rung + 1; r <= LINK_LADDER.length; r += 1) {
    const step = LINK_LADDER[r - 1];
    const reason = skipReason(step, ep, cfg, silent);
    if (reason) { skipped.push({ rung: r, action: step.action, reason }); continue; }
    if (step.disruptive && busy) {
      const busySince = ep.busySince ?? now;
      if (now - busySince < cfg.maxBusyWaitMs) {
        // Hold the rung below this one; the next tick asks again.
        return {
          episode: { ...ep, rung: r - 1, checkAt: 0, busySince },
          action: { type: 'deferred', step, reason: 'busy', waitedMs: now - busySince, opened, skipped },
        };
      }
    }
    return {
      episode: {
        ...ep, rung: r, checkAt: now + step.checkAfterMs, lastAction: step.action, busySince: null,
        adapterResets: step.action === 'adapterReset' ? [...ep.adapterResets, now] : ep.adapterResets,
        powerCycles: step.action === 'instrumentPower' ? [...ep.powerCycles, now] : ep.powerCycles,
      },
      action: {
        type: 'attempt', step, opened, skipped,
        ...(silent && step.action === 'instrumentPower' ? { reason: 'piano-silent' } : {}),
      },
    };
  }
  return giveUp({ ...ep, rung: LINK_LADDER.length }, now, 'ladder-exhausted', skipped, opened);
}

function skipReason(step, ep, cfg, silent) {
  if (silent && (step.action === 'linkCycle' || step.action === 'adapterReset')) return 'piano-silent';
  if (step.action === 'adapterReset') {
    if (!cfg.adapterResetAvailable) return 'adapter-cannot-reset';
    if (ep.adapterResets.length >= cfg.maxAdapterResetsPerHour) return 'adapter-reset-cap';
  }
  if (step.action === 'instrumentPower') {
    if (!cfg.powerCycleAvailable) return 'no-plug';
    if (ep.powerCycles.length >= cfg.maxPowerCyclesPerHour) return 'power-cycle-cap';
  }
  return null;
}

function giveUp(ep, now, reason, skipped = [], opened = false) {
  return {
    episode: { ...ep, phase: 'needs-help', checkAt: 0, lastAction: null, gaveUpAt: now, alerted: true, busySince: null },
    action: { type: 'gave-up', reason, notify: !ep.alerted, skipped, opened },
  };
}
