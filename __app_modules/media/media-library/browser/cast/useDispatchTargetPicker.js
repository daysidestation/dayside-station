// frontend/src/modules/Media/cast/useDispatchTargetPicker.js
// State for the tap-a-device cast picker. Single-select is the primary
// interaction: a tap on a screen that is free sends at once; a tap on a screen
// that is playing something asks, in that row, before replacing it
// (`pendingId`). Multi-select is an explicit opt-in and the only path with a
// confirm button. Mode stays transfer/fork internally; the UI shows it as one
// "Stop it here" switch whenever something plays here. This device is never a
// row among the screens: it is `here` (offered last), and choosing it runs the
// item on the local session itself. A `snapshot` source dispatches in adopt
// mode (hand-off).
import { getUser } from '@/lib/auth.js';
import { usePickFor } from "../search/pickFor.js";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useFleetContext } from "../fleet/useFleetContext.js";
import { useDispatch } from "./useDispatch.js";
import { useCastTarget } from "./useCastTarget.js";
import { useHandOff } from "./useHandOff.js";
import { useControllerSnapshot } from "../controller/useControllerSnapshot.js";
import { LocalSessionContext } from "../session/LocalSessionContext.js";
import { ClientIdentityContext } from "../identity/ClientIdentityProvider.jsx";
import { describeBusy } from "./castCopy.js";
import mediaLog from "../logging/mediaLog.js";
import { isGameId } from "@shared-contracts/media/itemFormat.mjs";
import { gameFacts } from "./gameTargets.js";
import { itemKind } from "../habits/mediaHabits.js";
import { canPlayOn, deviceWords, isAudioOnlyDevice, ownComputer, readsDocuments, unableWords } from "../habits/playDestination.js";
import { usePlayDestination } from "../habits/usePlayDestination.js";
import { executeItemAction } from "../actions/itemAction.js";
import { collectionItemsOf } from '@shared-contracts/media/item-action.mjs';
import { rankScreens, screenCanTop } from "../fleet/screenRanking.js";
import { usePhoneKeeps, useWatchPhoneKeeps } from "./usePhoneKeeps.jsx";
import { expandPhoneInstalls } from "./phoneKeeps.js";
import { deviceKind } from "./castCopy.js";

/** The `pendingId` of this device's own row while it asks before replacing. */
export const HERE_ID = '__here__';

const LOCAL_ACTIVE_STATES = new Set(['playing', 'paused', 'buffering', 'stalled']);

/**
 * Is anything playing (or paused mid-something) locally? Drives whether the
 * "move vs keep playing here" choice is even worth showing. A hand-off
 * source implies local playback by construction; otherwise read the local
 * session controller when one is mounted, defaulting to false.
 */
export function useLocalPlaybackActive(source) {
  const local = useContext(LocalSessionContext);
  const controller = local?.controller ?? null;
  const snap = useControllerSnapshot(controller);
  if (source?.getSnapshot || source?.snapshot) return true;
  return !!(snap?.currentItem && LOCAL_ACTIVE_STATES.has(snap.state));
}

export function useDispatchTargetPicker({ source, onComplete, intent = 'dispatch', sendTo = null } = {}) {
  const fleet = useFleetContext();
  const { dispatchToTarget } = useDispatch();
  const handOff = useHandOff();
  // A search opened for one device ends with whatever is sent, wherever it goes.
  const pick = usePickFor();
  const { targetIds: defaultTargets, mode: defaultMode, setMode: rememberMode } = useCastTarget();
  const local = useContext(LocalSessionContext)?.controller ?? null;
  // What is being sent decides which devices can take it. Kind is read first so
  // a film never keeps a sound-only device selected (an aim set earlier for music).
  const sourceItem = source?.itemAction?.item ?? source?.item
    ?? (source?.getSnapshot ? null : source?.snapshot?.currentItem) ?? null;
  const kind = source?.show ? (isGameId(source.show.contentId) ? 'game' : 'document') : itemKind(sourceItem);
  const game = kind === 'game';
  const audioOutputsDisabled = kind === 'video' || kind === 'document' || game;
  const audioOnlyIds = useMemo(
    () => new Set((fleet.devices ?? []).filter((d) => isAudioOnlyDevice(d, deviceWords(d, fleet.registry?.byId))).map((d) => d.id)),
    [fleet.devices, fleet.registry?.byId],
  );
  // `phone#<installId>` rows belong to the `phone` device.
  const isBlockedId = useCallback(
    (id) => audioOutputsDisabled && audioOnlyIds.has(String(id).split('#')[0]),
    [audioOutputsDisabled, audioOnlyIds],
  );
  const [selectedRaw, setSelected] = useState(() => new Set(defaultTargets));
  // Ticked by a press in this chooser, not remembered from another time.
  const [pressed, setPressed] = useState(() => new Set());
  const [multi, setMulti] = useState(() => defaultTargets.length > 1 && !game);
  // A play, queue or show source has no session to move, so it can only ever fork.
  const noSnapshotSource = !!(source?.play || source?.queue || source?.show) && !(source?.getSnapshot || source?.snapshot);
  const localPlaying = useLocalPlaybackActive(source);
  const localSnap = useControllerSnapshot(local);
  // What plays on this device, from its own session (the fleet's copy lags).
  const localNow = localSnap?.currentItem && LOCAL_ACTIVE_STATES.has(localSnap.state)
    ? { title: localSnap.currentItem.title ?? null, state: localSnap.state }
    : null;
  // PLACE.6a/AC2: a one-off Play on… of an item, while something plays HERE,
  // asks at that moment whether this device stops (Move) or keeps playing,
  // pre-set to the remembered choice. Brief shows and destination-only picks
  // never touch local playback, so they never ask.
  // Reading on a screen leaves what plays here alone too.
  const asksKeepOrStop = noSnapshotSource && !source?.show && !source?.brief && intent !== 'destination' && localPlaying;
  const [mode, setModeState] = useState(
    asksKeepOrStop ? (defaultMode ?? 'transfer')
      : (source?.itemAction || source?.brief || noSnapshotSource ? 'fork' : (defaultMode ?? 'transfer'))
  );
  const setMode = useCallback((next) => {
    setModeState(next);
    if (asksKeepOrStop) {
      rememberMode?.(next);
      mediaLog.playOnChoiceChanged({ mode: next });
    }
  }, [asksKeepOrStop, rememberMode]);
  const [dispatchError, setDispatchError] = useState(null);
  // This only controls whether the picker can offer playback choices. A
  // getSnapshot source can disappear between render and submit, so it must
  // never be used as proof that submit has a payload to dispatch.
  const hasPotentialContent = !!(source?.getSnapshot || source?.snapshot || source?.play || source?.queue || source?.show);
  const hasMoveSnapshot = !!(source?.getSnapshot || source?.snapshot);
  // Move needs exactly one screen. Judged on the screens actually being sent
  // to (a tap sends before React has re-rendered the selection).
  const moveBlockedFor = useCallback((count) => hasPotentialContent && mode === 'transfer' && !asksKeepOrStop
    && !(hasMoveSnapshot && count === 1), [hasPotentialContent, mode, asksKeepOrStop, hasMoveSnapshot]);

  // What is being sent decides which screens can take it: a film never lists
  // a speaker, and a screen that takes no content is never offered at all.
  // Order (fleet/screenRanking.js): the screen ▶ would use first, then the
  // screens this browser uses for this kind of thing, then what is on now,
  // then by name. The picker shows the first few and puts the rest (asleep
  // screens, browser tabs) under More. Ordering and "Usual" come from the
  // habit, not from a sticky This device: choosing here must not hide the
  // usual screen in Play on….
  const { destinationFor, recordPlay, screenWeightsFor } = usePlayDestination({ here: false });
  const learnedFirst = sourceItem ? destinationFor(sourceItem) : null;
  // Keep the owner's computer visible among screens even on its first game, before it has a history.
  const user = game ? getUser() : null;
  const computer = game && ownComputer(fleet.devices, user?.username ?? user?.sub);
  const preferred = learnedFirst && learnedFirst.source !== 'here' ? learnedFirst.targetIds : [];
  const preferredIds = computer && !preferred.includes(computer.id) ? [...preferred, computer.id] : preferred;
  const localId = fleet.identity?.deviceId ?? null;
  const isLocalDevice = (device) => device?.isLocal === true || (!!localId && device?.id === localId);
  const fleetDevices = (fleet.devices ?? []).filter((device) => !device.removed);
  const soundOnlyDevice = (device) => isAudioOnlyDevice(device, deviceWords(device, fleet.registry?.byId));
  // Screens are what can play this and show a picture; sound-only devices
  // (speakers, headphones, the phone app) are their own list, offered after
  // the screens. For a film they are listed but cannot take it.
  const canPlay = (device) => canPlayOn(device, kind, deviceWords(device, fleet.registry?.byId), gameFacts(sourceItem)?.library?.system ?? null);
  const playable = fleetDevices.filter(device => canPlay(device) && !soundOnlyDevice(device)
    // A game always comes by this list, also when the search was opened for one device.
    && (!game || !pick || device.id === pick.deviceId)
    && (kind !== 'document' || readsDocuments(device, fleet.registry?.byId)));
  const soundOnly = kind === 'document' || game ? [] : fleetDevices.filter(device => soundOnlyDevice(device) && !isLocalDevice(device));
  const weights = screenWeightsFor(sourceItem);
  // Two live installs of a phone are two rows, by model; a play from one names it.
  const { views: phoneViews } = usePhoneKeeps();
  const isPhone = (device) => deviceKind(device) === 'phone';
  useWatchPhoneKeeps(null, { always: playable.some(isPhone) || (kind !== 'video' && soundOnly.some(isPhone)) });
  const devices = expandPhoneInstalls(
    rankScreens(playable.filter(device => !isLocalDevice(device)), { preferredIds, weights }),
    phoneViews, isPhone,
  );
  const audioOutputs = expandPhoneInstalls(
    rankScreens(soundOnly, { preferredIds, weights }),
    phoneViews, isPhone,
  );
  // Only a device in the list is a target: an aim nobody can name (the list could not be read, or the device
  // is gone) is not ticked, not counted and not sent to.
  const offeredIds = [...devices, ...audioOutputs].map((device) => device.id).filter((id) => !isBlockedId(id));
  const offeredKey = offeredIds.join('\n');
  // A tick lasts only while its device is listed: the button must never gain a name between reading and pressing. One
  // that goes keeps its tick only when it was pressed here and nothing else is named meanwhile. A list that is not
  // read yet has lost nobody.
  const [listed, setListed] = useState('');
  if (listed !== offeredKey) {
    setListed(offeredKey);
    const named = offeredIds.filter((id) => selectedRaw.has(id));
    const kept = offeredIds.length && named.length ? named : [...selectedRaw].filter((id) => pressed.has(id));
    setSelected(new Set(kept));
  }
  const selected = useMemo(() => new Set(offeredIds.filter((id) => selectedRaw.has(id))), [selectedRaw, offeredKey]); // eslint-disable-line react-hooks/exhaustive-deps -- offeredKey names offeredIds
  const moveSupported = hasMoveSnapshot && selected.size === 1;
  const moveUnavailable = selected.size > 0 && moveBlockedFor(selected.size);
  const canTop = screenCanTop({ preferredIds, weights });
  // "Usual" is only ever a learned habit, never the current aim.
  const usualIds = learnedFirst?.source === 'learned' ? learnedFirst.targetIds : [];
  // This browser's own name: its fleet row when the bus has it, else the name
  // it was given here (the fleet hears about itself only over the bus).
  const clientIdentity = useContext(ClientIdentityContext);
  const fleetLocal = (fleet.devices ?? []).find(isLocalDevice) ?? null;
  const localDevice = fleetLocal ?? (clientIdentity?.displayName
    ? { id: localId ?? null, name: clientIdentity.displayName, type: 'browser', isLocal: true }
    : null);
  const itemAction = source?.itemAction ?? null;
  const canRunHere = !!itemAction && typeof local?.execute === 'function';
  // This device as a choice: always in the destination sheet; for a one-off
  // send only when it can run the item here (a brief show or a hand-off of
  // what already plays here has nothing to do on this device).
  const here = intent === 'destination'
    ? { device: localDevice }
    : (kind !== 'document' && !game && !source?.brief && !hasMoveSnapshot && (canRunHere || (fleetLocal && fleetDevices.some(device => canPlay(device) && isLocalDevice(device)))))
      ? { device: localDevice }
      : null;
  const [pendingId, setPendingId] = useState(null);

  // Every mount of this picker IS an "open" — it's only ever rendered while
  // a popover/portal/sheet is showing it (CastButton, NowPlayingView's
  // handoff section, DestinationLine's device sheet). Logged once per open
  // with whatever the fleet offered at that moment.
  const devicesRef = useRef(devices);
  devicesRef.current = audioOutputsDisabled ? devices : [...devices, ...audioOutputs];
  useEffect(() => {
    mediaLog.castSheetOpened({ offeredDeviceIds: devicesRef.current.map((d) => d.id) });
     
  }, []);

  // NF-TAP-10: in single-select every tap is the send. Only replacing what a
  // screen is playing asks first, in the row itself; a brief show returns the
  // screen to its programme and an Add appends, so neither ever replaces.
  const submitRef = useRef(null);
  const replaces = !source?.brief && itemAction?.kind !== 'add' && intent !== 'destination';
  const asksBeforeReplacing = useCallback((entry) => replaces && !!describeBusy(entry), [replaces]);

  // Tap a row: in single mode it sends (or asks to replace); in multi mode it
  // toggles that screen into the selection the confirm button sends.
  const select = useCallback((id) => {
    if (isBlockedId(id)) return;
    setPressed((prev) => new Set(prev).add(id));
    if (multi) {
      setPendingId(null);
      setSelected((prev) => {
        const next = new Set(offeredIds.filter((one) => prev.has(one)));
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      return;
    }
    setSelected(new Set([id]));
    if (pendingId !== id && asksBeforeReplacing(fleet.store?.getEntry?.(id))) {
      setPendingId(id);
      mediaLog.playOnReplaceAsked?.({ targetId: id });
      return;
    }
    setPendingId(null);
    submitRef.current?.([id]);
  }, [multi, pendingId, asksBeforeReplacing, fleet.store, isBlockedId, offeredKey]); // eslint-disable-line react-hooks/exhaustive-deps -- offeredKey names offeredIds

  /** The row's own "Play here instead": sends to the screen it asked about. */
  const confirmReplace = useCallback((id) => {
    setPendingId(null);
    if (id === HERE_ID) return hereRef.current?.({ confirmed: true });
    return submitRef.current?.([id], { replaceOk: true });
  }, []);
  const cancelReplace = useCallback(() => setPendingId(null), []);

  // Leaving multi mode collapses the selection back to one device so the
  // single-select invariant holds.
  const toggleMulti = useCallback(() => {
    setPendingId(null);
    setMulti((wasMulti) => {
      if (wasMulti) setSelected((prev) => new Set(offeredIds.filter((id) => prev.has(id)).slice(0, 1)));
      return !wasMulti;
    });
  }, [offeredKey]); // eslint-disable-line react-hooks/exhaustive-deps -- offeredKey names offeredIds

  const canSubmit = selected.size > 0;

  const submit = useCallback(async (idsOverride, { replaceOk = false } = {}) => {
    // A film never goes to a sound-only device, whatever asked for it.
    const chosen = (Array.isArray(idsOverride) ? idsOverride : Array.from(selected)).filter((id) => !isBlockedId(id));
    if (chosen.length === 0) return;
    if (moveBlockedFor(chosen.length)) {
      setDispatchError(hasMoveSnapshot
        ? 'Move playback to one screen at a time.'
        : 'Move needs an active session. Keep playing here instead.');
      return { ok: false, error: 'move-unsupported' };
    }
    const targetIds = chosen;
    const params = { targetIds, mode };
    // Hand-off snapshots are captured AT SUBMIT so the position is current.
    const snapshot = source?.getSnapshot?.() ?? source?.snapshot;
    if (snapshot) {
      params.snapshot = snapshot;
      mediaLog.handoffInitiated({ deviceIds: targetIds, mode });
    }
    else if (source?.show) {
      params.show = source.show;
      // A game asks the server too, in case the screen shows something this page has not heard of.
      if (game && replaceOk) params.replaceOk = true;
    }
    else if (source?.play) params.play = source.play;
    else if (source?.queue) params.queue = source.queue;
    // Human title for the progress tray (never the raw content id).
    const title = source?.title ?? snapshot?.currentItem?.title ?? null;
    if (title) params.title = title;
    if (source?.itemAction) params.itemAction = source.itemAction;
    if (source?.brief) params.brief = true;
    // The UI can expose a source before it resolves. Re-check the payload at
    // submit time so stopped playback cannot become an invalid dispatch.
    const hasDispatchContent = !!(params.snapshot || params.play || params.queue || params.show);
    if (hasPotentialContent && !hasDispatchContent) {
      setDispatchError('Playback is no longer available. Nothing was moved.');
      return { ok: false, error: 'content-unavailable' };
    }

    // A destination-only sheet (DestinationLine) mounts this picker with no
    // source at all: it changes the preferred target but does not dispatch.
    let dispatchIds = [];
    if (hasDispatchContent && mode === 'transfer' && !asksKeepOrStop) {
      const outcome = await handOff(targetIds[0], { mode });
      if (!outcome?.ok) {
        setDispatchError(outcome?.error === 'still-opening' ? 'It is still being opened. Try again in a moment.'
          : `Could not confirm the move${outcome?.error ? `: ${outcome.error}` : ''}. Playback here was kept.`);
        return outcome ?? { ok: false, error: 'move-unconfirmed' };
      }
      setDispatchError(null);
      // Moving what plays here to a screen is a choice of where it is watched.
      recordPlay(sourceItem ?? snapshot?.currentItem ?? null, targetIds);
      onComplete?.({ targetIds, mode });
      return outcome;
    }
    if (hasDispatchContent) {
      try {
        if (asksKeepOrStop) {
          // The item is a second-room start either way; Move additionally
          // stops THIS device, but only once the screen has accepted the
          // start, and only if this device is still on what it was playing.
          params.mode = 'fork';
          const identity = mode === 'transfer' ? (local?.portability?.capture?.()?.identity ?? null) : null;
          mediaLog.playOnChoiceApplied({ mode, targetIds });
          if (mode === 'transfer') {
            params.onConfirmed = () => {
              const result = identity && local?.portability?.stopIfCurrent
                ? local.portability.stopIfCurrent(identity)
                : { ok: false, code: 'NO_IDENTITY' };
              mediaLog.playOnStopHere({ targetIds, ok: result?.ok === true, code: result?.code ?? null });
            };
          }
        }
        dispatchIds = await dispatchToTarget(params);
        // A play chosen on purpose teaches where this kind of thing is watched.
        if (!params.brief && (params.play || params.snapshot || params.show)) {
          recordPlay(sourceItem ?? snapshot?.currentItem ?? null, targetIds);
        }
      } catch {
        setDispatchError('Could not start playback on that device. Nothing was moved.');
        return { ok: false, error: 'dispatch-failed' };
      }
    }
    if (hasDispatchContent && (!Array.isArray(dispatchIds) || dispatchIds.length === 0)) {
      setDispatchError('Could not start playback on that device. Nothing was moved.');
      return { ok: false, error: 'dispatch-failed' };
    }
    setDispatchError(null);
    if (hasDispatchContent) pick?.clear();
    onComplete?.({ targetIds, mode });
    return { ok: true, dispatchIds };
  }, [moveBlockedFor, hasMoveSnapshot, selected, mode, source, dispatchToTarget, handOff, onComplete, hasPotentialContent, asksKeepOrStop, local, recordPlay, sourceItem, pick, game]);

  submitRef.current = submit;
  // `sendTo`: the screen was named by the press that opened this list. It is as if its row were pressed, once, as the
  // list opens: what it shows is still asked about, and a failure leaves the list open. A name or a screen that comes
  // later sends nothing: nobody pressed for it.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (sendTo && offeredIds.includes(sendTo)) select(sendTo);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- only what was known as the list opened

  // This device's row. The destination sheet just aims here; a one-off send
  // runs the item on the local session (what Play here does), asking first
  // when that would replace what plays here. Without a local session that can
  // take it, it falls back to sending to this browser like any screen.
  const hereRef = useRef(null);
  const playHere = useCallback(async ({ confirmed = false } = {}) => {
    if (intent === 'destination') {
      onComplete?.({ targetIds: [], mode });
      return { ok: true };
    }
    const localBusy = replaces && !!localNow;
    if (!confirmed && localBusy) {
      setPendingId(HERE_ID);
      mediaLog.playOnReplaceAsked?.({ targetId: 'local' });
      return { ok: false, pending: true };
    }
    setPendingId(null);
    if (canRunHere) {
      mediaLog.playOnHere({ kind: itemAction.kind, contentId: itemAction.item?.contentId ?? null });
      let result;
      try {
        // A compacted collection (History's replay) takes its shared play context back here.
        result = await executeItemAction({ kind: itemAction.kind, item: itemAction.item, collectionItems: collectionItemsOf(itemAction), destination: local });
      } catch (error) {
        result = { ok: false, reason: error?.message };
      }
      if (result?.ok === false) {
        setDispatchError('Could not start it here.');
        return result;
      }
      setDispatchError(null);
      pick?.clear();
      if (itemAction.kind === 'playNow') recordPlay(sourceItem, []);
      onComplete?.({ targetIds: [], mode: 'fork' });
      return result ?? { ok: true };
    }
    if (fleetLocal) return submit([fleetLocal.id]);
    return { ok: false, error: 'no-local' };
  }, [intent, onComplete, mode, fleetLocal, replaces, localNow, canRunHere, itemAction, local, recordPlay, sourceItem, submit, pick]);
  hereRef.current = playHere;

  return {
    devices, audioOutputs, audioOutputsDisabled, kind, selected, aimed: defaultTargets.length > 0 || selectedRaw.size > 0, multi, mode, asksKeepOrStop, canSubmit, localPlaying, hasPotentialContent, moveSupported, moveUnavailable, dispatchError,
    usualIds, here, pendingId, localNow, canTop, why: unableWords(learnedFirst, kind),
    select, toggleMulti, setMode, submit, playHere, confirmReplace, cancelReplace,
  };
}

export default useDispatchTargetPicker;
