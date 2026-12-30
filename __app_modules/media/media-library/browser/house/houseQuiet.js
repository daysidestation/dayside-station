// frontend/src/modules/Media/house/houseQuiet.js
// Pause all / Stop all / Resume all (RQ-STEER-13, STEER.11a): one step to
// quiet the house. Fans out over every screen's own session transport (the
// same remote controllers a row's Pause uses) plus this page's own
// session, remembers which screens a Pause all actually paused so Resume all
// brings back exactly those, and reports through the one outcome system —
// every screen it could not reach is named as not paused/stopped.
import { useCallback, useContext, useState, useSyncExternalStore } from 'react';
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { PeekContext } from "../peek/PeekContext.js";
import { LocalSessionContext } from "../session/LocalSessionContext.js";
import { DispatchContext } from "../cast/DispatchProvider.jsx";
import { getLocalPlayerFeatures } from "../session/localPlayerFeatures.js";
import { formatOf } from '../../../../../shared/contracts/media/itemFormat.mjs';
import { activityTitle } from '../../../../../shared/contracts/device-activity/title.mjs';
import { kindOf, shownActivities } from "../fleet/houseNow.js";
import { readableTitle } from '../household/householdModel.js';
import { thisPage } from "../fleet/thisPage.js";
import { useFleetSummary } from "../fleet/useFleetSummary.js";
import { quietSummary } from "./houseCopy.js";
import houseLog from "./houseLog.js";

export const LOCAL_TARGET = 'local';
const ACTIVE = new Set(['playing', 'paused', 'buffering', 'stalled']);
const ANSWER_TIMEOUT_MS = 8_000;
const NO_SUB = () => () => {};
const NO_SNAP = () => null;
const NONE = [];

function hasLocalMusic() {
  return !!getLocalPlayerFeatures().getState().musicBehind;
}

function unreachable(device, entry) {
  return entry?.offline === true || device?.state === 'offline' || device?.connected === false;
}

/** The game a device has on, or null: `{ title, activityId }`, without an id when the device tells no activity of it. */
function gameOn(activity, entry) {
  const row = shownActivities(activity).find(({ schema }) => schema === 'game.session');
  if (row) return { title: activityTitle(row), activityId: row.id };
  const item = entry?.snapshot?.currentItem;
  return item && formatOf(item) === 'game' ? { title: readableTitle(item), activityId: null } : null;
}

/**
 * Which devices a house-wide action touches: those the Devices page counts as playing or paused (`on`, from
 * fleet/houseNow.js), so not one in use for something else and not one that is only remembered. Pure.
 * @param {'pause'|'stop'|'resume'} verb
 * A Stop all also reaches a screen that is idle but still has music behind a
 * slideshow (kept after a Stop): those targets are `musicOnly` — only the
 * music is stopped, there is no transport to stop.
 * A Stop all never ends a game: that is for whoever is told that it is `left` on.
 * @returns {{targets: {id,name,musicOnly?}[], missed: {id,name,reason}[], left: {id,name,title,activityId}[]}}
 */
export function planQuiet(verb, { devices = [], on = new Map(), getEntry = () => null, localState = null, resumable = null, localMusic = false, activities = null } = {}) {
  const wanted = (kind, id) => {
    if (verb === 'resume') return Array.isArray(resumable) && resumable.includes(id);
    return kind === 'playing' || (verb === 'stop' && kind === 'paused');
  };
  const here = thisPage().name;
  const targets = [];
  const missed = [];
  const left = [];
  for (const device of devices) {
    if (device.isLocal) continue; // this page is steered locally below
    const id = device.sourceId ?? device.id;
    const name = device.name ?? device.id;
    const entry = getEntry(id);
    // A resume targets a remembered screen whatever it reports now.
    const now = on.get(device.id);
    const game = verb === 'stop' && now?.sure ? gameOn(activities?.get(device.id), entry) : null;
    if (game) left.push({ id, name, ...game });
    if (game || !wanted(now?.sure ? now.kind : null, id)) {
      const keptMusic = verb === 'stop' && !entry?.isStale && !!(entry?.snapshot?.controls?.musicBehind ?? device.snapshot?.controls?.musicBehind);
      if (keptMusic && !unreachable(device, entry)) targets.push({ id, name, musicOnly: true });
      continue;
    }
    if (unreachable(device, entry)) missed.push({ id, name, reason: 'not reachable' });
    else targets.push({ id, name });
  }
  if (wanted(ACTIVE.has(localState) ? kindOf(localState) : null, LOCAL_TARGET)) targets.push({ id: LOCAL_TARGET, name: here });
  else if (verb === 'stop' && localMusic) targets.push({ id: LOCAL_TARGET, name: here, musicOnly: true });
  return { targets, missed, left };
}

function withTimeout(promise) {
  let timer;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ANSWER_TIMEOUT_MS); }),
  ]).finally(() => clearTimeout(timer));
}

const ACTION = { pause: 'pause', stop: 'stop', resume: 'play' };

/** The house-wide actions, for the house view and the handle. */
export function useHouseQuiet() {
  const fleet = useContext(FleetContext);
  const peek = useContext(PeekContext);
  const local = useContext(LocalSessionContext)?.controller ?? null;
  const outcomes = useContext(DispatchContext);
  const [busy, setBusy] = useState(null);
  const localState = useSyncExternalStore(
    local?.subscribe ? (cb) => local.subscribe(cb) : NO_SUB,
    local?.getSnapshot ? () => local.getSnapshot()?.state ?? null : NO_SNAP,
    local?.getSnapshot ? () => local.getSnapshot()?.state ?? null : NO_SNAP,
  );
  const localMusic = useSyncExternalStore(getLocalPlayerFeatures().subscribe, hasLocalMusic, hasLocalMusic);
  const { on } = useFleetSummary();
  const devices = fleet?.devices ?? NONE;
  const activities = fleet?.activities ?? null;
  const store = fleet?.store ?? null;
  const resumable = fleet?.quiet?.resumable ?? null;
  const setResumable = fleet?.quiet?.setResumable;

  const run = useCallback(async (verb) => {
    const getEntry = (id) => store?.getEntry?.(id) ?? null;
    const { targets, missed, left } = planQuiet(verb, { devices, on, getEntry, localState, resumable, localMusic: hasLocalMusic(), activities });
    setBusy(verb);
    const done = [];
    const doneIds = [];
    const failed = [];
    await Promise.all(targets.map(async (target) => {
      const transport = target.id === LOCAL_TARGET ? local?.transport : peek?.getController?.(target.id)?.transport;
      const send = transport?.[ACTION[verb]];
      if (target.musicOnly) {
        // Idle, but music kept behind a finished slideshow: Stop all ends it.
        try {
          const music = target.id === LOCAL_TARGET
            ? getLocalPlayerFeatures().musicBehind('stop')
            : peek?.getController?.(target.id)?.sessionControls?.musicBehind?.('stop');
          const result = await withTimeout(music);
          if (result && result.ok === false) throw new Error(result.error ?? result.code ?? 'refused');
          done.push(target.name);
          doneIds.push(target.id);
        } catch {
          failed.push({ ...target, reason: "didn't answer" });
        }
        return;
      }
      if (typeof send !== 'function') {
        failed.push({ ...target, reason: "can't be controlled" });
        return;
      }
      try {
        const result = await withTimeout(verb === 'stop' ? send({ keepMusic: false }) : send());
        if (result && result.ok === false) throw new Error(result.error ?? result.code ?? 'refused');
        // A house-wide stop means quiet: music left behind a slideshow goes too
        // (a person's own Stop is asked "Keep the music?"; this one is not).
        if (verb === 'stop' && target.id !== LOCAL_TARGET && getEntry(target.id)?.snapshot?.controls?.musicBehind) {
          try { await withTimeout(peek?.getController?.(target.id)?.sessionControls?.musicBehind?.('stop')); } catch { /* best effort */ }
        }
        if (verb === 'stop' && target.id === LOCAL_TARGET && getLocalPlayerFeatures().getState()?.musicBehind) {
          try { await withTimeout(getLocalPlayerFeatures().musicBehind('stop')); } catch { /* best effort */ }
        }
        done.push(target.name);
        doneIds.push(target.id);
      } catch {
        // A refusal, an ack timeout or no answer at all: not quieted.
        failed.push({ ...target, reason: "didn't answer" });
      }
    }));
    const allMissed = [...missed, ...failed.sort((a, b) => a.name.localeCompare(b.name))];
    if (verb === 'pause') setResumable?.(doneIds.length ? doneIds : resumable);
    else if (verb === 'stop') setResumable?.(null);
    else setResumable?.(failed.length ? failed.map((f) => f.id) : null);
    const copy = quietSummary(verb, { done, missed: allMissed.map(({ name, reason }) => ({ name, reason })) });
    houseLog.quietAll({ verb, targets: targets.map((t) => t.id), done: doneIds, missed: allMissed.map((m) => ({ id: m.id, reason: m.reason })), left: left.map((g) => g.id) });
    if (allMissed.length) houseLog.quietAllUnreached({ verb, missed: allMissed.map((m) => m.id) });
    outcomes?.recordLocal?.({
      kind: `${verb}All`,
      phase: allMissed.length ? 'failed' : 'confirmed',
      item: { contentId: null, title: null },
      command: { copy, ...(left.length > 0 && { left }) },
    });
    setBusy(null);
    return { done: doneIds, missed: allMissed };
  }, [devices, activities, on, store, localState, resumable, setResumable, local, peek, outcomes]);

  const pauseAll = useCallback(() => run('pause'), [run]);
  const stopAll = useCallback(() => run('stop'), [run]);
  const resumeAll = useCallback(() => run('resume'), [run]);

  const count = (verb) => {
    const { targets, missed } = planQuiet(verb, { devices, on, getEntry: (id) => store?.getEntry?.(id) ?? null, localState, localMusic, activities });
    return targets.length + missed.length;
  };

  return {
    pauseAll, stopAll, resumeAll, busy,
    canResume: Array.isArray(resumable) && resumable.length > 0,
    resumable: resumable ?? [],
    playingCount: count('pause'),
    activeCount: count('stop'),
  };
}

export default useHouseQuiet;
