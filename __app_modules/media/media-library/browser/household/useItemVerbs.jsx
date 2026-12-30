// frontend/src/modules/Media/household/useItemVerbs.jsx
// The full verb set for an item wherever it appears on the start page, in
// Played earlier, or in an item's details (FIND.9a/AC2, FIND.11a/AC3):
// open / play at the aim / shuffle / play next / play first / add / play on… /
// add on… / details, plus favourite (FIND.12a), watched marks (FIND.10a/AC6)
// and removal from the household list (FIND.13a).
//
// Play obeys the saved spots (PLAY.4a): one spot → continue from it with
// Start over on the confirmation; screens holding different spots → the
// person chooses; no spot → from the beginning.
import React, { useCallback, useState } from 'react';
import { peekApiResource } from "../../../../../frontend/src/lib/hooks/useApiResource.js";
import { askKind, useContentDispatch } from "../search/useContentDispatch.js";
import { useNav } from "../shell/NavProvider.jsx";
import { isContainer } from "../../../../../__capabilities/content-catalog/browser/combobox-state.mjs";
import { isGame } from "../cast/gameTargets.js";
import { ItemDestinationPicker } from "../actions/ItemDestinationPicker.jsx";
import { isReadKind } from '../habits/useReading.js';
import mediaLog from "../logging/mediaLog.js";
import { HOUSEHOLD_PATHS } from "./householdApi.js";
import { fixedStart, resolveHouseholdEntry, resumePlan } from "./householdModel.js";
import { useHouseholdActions, useScreenNamer } from "./useHousehold.js";
import { SpotChooser } from "./SpotChooser.jsx";
import { usePhoneKeeps } from "../cast/usePhoneKeeps.jsx";
import { useOpenWindow } from '../cast/useOpenWindow.js';
import { usePutOnDisplay } from '../browse/PutOnDisplay.jsx';
import { episodeContextOf } from '@shared-contracts/media/episodeContext.mjs';

/** The household entry (spots) for an item, from whatever the start page already loaded. */
function householdEntryFor(contentId) {
  const cached = path => ({ data: peekApiResource(path) });
  return resolveHouseholdEntry(contentId, cached(HOUSEHOLD_PATHS.carryOn), cached(HOUSEHOLD_PATHS.recent)).entry;
}

export function isCollection(item) {
  return !!item && item.itemType !== 'leaf' && isContainer(item);
}

export function useItemVerbs() {
  const { dispatch, dispatchLeafVerb, playContainerAsQueue, playItemsAsQueue, addContainerToQueue } = useContentDispatch();
  const { push } = useNav();
  const household = useHouseholdActions();
  const nameFor = useScreenNamer();
  const phoneKeeps = usePhoneKeeps();
  const putOnDisplay = usePutOnDisplay();
  const newWindow = useOpenWindow();
  const [oneShot, setOneShot] = useState(null);
  const [choice, setChoice] = useState(null);

  const playLeaf = useCallback((item, record, from) => {
    // The caller knows where it starts (History names the place, a next episode its beginning, a chapter is a part of its recording): no question, whatever is saved.
    const plan = item.segment || Number.isFinite(from.startAt) ? { kind: 'start' } : resumePlan(record, item);
    // A TV episode plays in its show: the show begun at the episode, its later
    // episodes after it (useContentDispatch `showId`). The household entry
    // names the show (its grandparentId); a bare tile item does not.
    const showId = episodeContextOf({ id: item.id, metadata: record ?? item }).showId ?? null;
    if (showId) from = { ...from, showId };
    if (plan.kind === 'choose') {
      mediaLog.spotChoiceShown({ contentId: item.id, spots: plan.spots.length });
      setChoice({ item, spots: plan.spots, from });
      return 'choose';
    }
    // Continue from the named spot itself, the one the page shows; the server
    // decides again when it plays (mediaSpots.mjs `placeToResume`).
    if (plan.kind === 'continue') from = { ...from, startAt: plan.spot.playhead };
    const route = dispatchLeafVerb('playNow', item.id, item, from);
    // A film nobody has chosen a screen for: ask where (Play on…), and keep the place.
    if (route !== 'ask') return route;
    const { targetIds, showId: _show, ...kept } = from;
    setOneShot({ kind: 'playOn', item, ...kept });
    return 'picker';
  }, [dispatchLeafVerb]);

  // `ctx.entry` is the item's household entry (its saved spots).
  // `ctx.entryPoint` is where the tap was, `{point, section, position}`, and
  // `ctx.launchedFrom` the container page it was on: both ride the play's
  // context to the ledger (media tech doc, "The item channel").
  // `ctx.start` is where a play begins when the caller knows: `{startAt: seconds}` (History).
  const run = useCallback((kind, item, ctx = {}) => {
    if (!item?.id) return undefined;
    // Keep on Phone / Remove / Cancel (lifecycle spec §3.2).
    if (phoneKeeps.run(kind, item)) return 'keep';
    const collection = isCollection(item);
    const from = {
      ...(ctx.entryPoint ? { entry: ctx.entryPoint } : {}),
      ...(ctx.launchedFrom ? { launchedFrom: ctx.launchedFrom } : {}),
      ...ctx.start,
    };
    const record = collection ? null : ctx.entry === undefined ? householdEntryFor(item.id) : ctx.entry;
    const start = fixedStart(record);
    switch (isReadKind(kind) ? 'read' : kind) {
      // A tap is a look: a collection opens its list, an item opens its
      // detail page. Playing is the tile's ▶ (`playNow`), never the tap.
      case 'tap':
      case 'open':
        return dispatch(item.id, item, { via: ctx.via ?? kind });
      case 'details':
        push('item', { contentId: item.id });
        return 'detail';
      case 'playNow': {
        // A game goes on from its own save, not from a spot in it, and its screen is always asked.
        if (isGame(item)) { setOneShot({ kind: 'playOn', item, ...from }); return 'picker'; }
        // `ctx.targetIds`: one play somewhere else, picked from the
        // destination list (the remembered destination stays).
        const at = Array.isArray(ctx.targetIds) ? { ...from, targetIds: ctx.targetIds } : from;
        if (!collection) return playLeaf(item, record, { ...at, ...start });
        const route = playContainerAsQueue(item.id, item, at);
        if (route === 'ask') { setOneShot({ kind: 'playOn', item, ...from }); return 'picker'; }
        return route;
      }
      // `ctx.items`: several leaf items played as one queue, in order (History's ▶).
      case 'playItems': {
        // A game in the sitting is no part of a queue.
        const items = (Array.isArray(ctx.items) && ctx.items.length ? ctx.items : [item]).filter((one) => !isGame(one));
        if (!items.length) { setOneShot({ kind: 'playOn', item, ...from }); return 'picker'; }
        const at = Array.isArray(ctx.targetIds) ? { ...from, targetIds: ctx.targetIds } : from;
        const route = playItemsAsQueue?.(items, at);
        if (route === 'ask') { setOneShot({ kind: 'playOn', item: items[0], items, ...from }); return 'picker'; }
        return route;
      }
      case 'playHere':
        return dispatchLeafVerb('playNow', item.id, collection ? { ...item, itemType: 'container' } : item,
          collection ? { ...from, targetIds: [], collection: true } : { ...from, ...start, targetIds: [] });
      case 'shuffle': {
        const route = playContainerAsQueue(item.id, item, { ...from, shuffle: true });
        if (route === 'ask') { setOneShot({ kind: 'playOn', item, ...from }); return 'picker'; }
        return route;
      }
      case 'read':
      case 'add':
      case 'playNext':
      case 'playFirst': {
        const route = collection && kind === 'add' ? addContainerToQueue(item.id, item, from)
          : dispatchLeafVerb(kind, item.id, collection ? { ...item, itemType: 'container' } : item, from);
        if (route === 'ask') { setOneShot({ kind: askKind(kind), item, ...from }); return 'picker'; }
        return route;
      }
      case 'playOn':
      case 'addOn':
        setOneShot({ kind, item, ...from, ...(kind === 'playOn' ? start : {}), why: ctx.why });
        return 'picker';
      case 'favourite':
      case 'unfavourite':
        return household.toggleFavourite(item, kind === 'unfavourite');
      case 'watched':
      case 'unwatched':
        return household.markWatched(item, kind === 'watched');
      case 'openWindow':
        newWindow.open(item);
        return 'window';
      case 'putOnDisplay':
        putOnDisplay.open(item);
        return 'picker';
      case 'hide':
        return household.removeFromList(item);
      default:
        return undefined;
    }
  }, [dispatch, playLeaf, push, playContainerAsQueue, playItemsAsQueue, addContainerToQueue, dispatchLeafVerb, household, phoneKeeps, putOnDisplay, newWindow]);

  const choose = useCallback((startAt, spot) => {
    const current = choice;
    setChoice(null);
    if (!current) return;
    mediaLog.spotChosen({ contentId: current.item.id, startAt, deviceId: spot?.deviceId ?? null });
    if (dispatchLeafVerb('playNow', current.item.id, current.item, { ...current.from, startAt }) === 'ask') setOneShot({ kind: 'playOn', item: current.item, ...current.from, startAt });
  }, [choice, dispatchLeafVerb]);

  const overlays = (
    <>
      <ItemDestinationPicker action={oneShot} onClose={() => setOneShot(null)} />
      <SpotChooser choice={choice} nameFor={nameFor} onChoose={choose} onClose={() => setChoice(null)} />
    </>
  );

  return { run, overlays, nameFor };
}
export default useItemVerbs;
