// frontend/src/modules/Media/search/useRowLabels.js
// What a result row calls its inline verbs (FIND.8b) — shared by both search
// surfaces and Browse:
//   - every playable row has ONE ▶, an icon (the cast mark when it plays on a
//     screen) named for screen readers "Play <title> on Office Screen" /
//     "Play <title> here" (habits/playDestination.js). The destination is
//     stated once, by the header; rows do not repeat it (owner 2026-12-01);
//   - a collection under way says "Continue S2E7" instead (in words: what,
//     not where);
//   - a camera or single photo's destination verb is "Show on…";
//   - the ⋯ menu's Play Now says the same place, and offers "Play here" when
//     the ▶ goes elsewhere.
// A tap on the row itself only ever opens the item — these labels are the
// only way a row plays.
import { useCallback } from 'react';
import { useCollectionContinue } from "../household/collectionContinue.js";
import { isShowItem } from "./showOn.js";
import { holdsGames, isGame } from "../cast/gameTargets.js";
import { readingOf } from "../lib/reading.js";
import { offersShuffle } from "../../../../../__capabilities/content-catalog/browser/kind-labels.mjs";
import { isContainer } from "../../../../../__capabilities/content-catalog/browser/combobox-state.mjs";
import { itemLabels, sendVerbOf, verbsOf } from "../shared/itemVerbs.js";
import { useStartingOn } from "../cast/useStartingOn.js";
import { usePickFor } from "./pickFor.js";
import { usePlayDestination } from "../habits/usePlayDestination.js";
import { usePlayingOn, wordsOn } from "../fleet/usePlayingOn.js";
import { useFavourites } from "../household/useHousehold.js";
import { itemMenuEntries, menuItemKind, splitItemMenu } from "../actions/itemMenuTable.js";
import { usePutOnDisplay } from '../browse/PutOnDisplay.jsx';
import { useOpenWindow } from '../cast/useOpenWindow.js';
import mediaLog from "../logging/mediaLog.js";
import { useReadWhere } from '../habits/useReadWhere.js';
import { entryIcon } from '../household/entryIcon.js';
import { usePhoneKeeps } from "../cast/usePhoneKeeps.jsx";

const withIcons = (entries) => entries.map((entry) => (entry.divider ? entry : { ...entry, Icon: entryIcon(entry.kind) }));

const logRowMenuMore = (counts) => mediaLog.listMoreExpanded({ surface: 'row-menu', ...counts });

/**
 * Addendum items 5–7 for any result row (search, Browse): the ⋯ entries from
 * the one menu table, "On <screen>" with its Pause, and whether this row's ▶
 * is the one spinning. `screenFor` names the screen its "Open <screen>" opens.
 */
export function useRowExtras() {
  const { isStarting } = useStartingOn();
  const { destinationFor } = usePlayDestination();
  const { playingOnFor, press } = usePlayingOn();
  const favourites = useFavourites();
  const phoneKeeps = usePhoneKeeps();
  const putOnDisplay = usePutOnDisplay();
  const read = useReadWhere();
  const { offered: windows } = useOpenWindow();
  const rowExtrasFor = useCallback((item) => {
    if (!item?.id) return { menu: null, playingOn: null, playBusy: false };
    const where = destinationFor(item);
    const { short, sentence } = itemLabels(item, where);
    const elsewhere = where.targetIds.length > 0;
    // Item 5: already on a screen → "On <screen>", Pause (or Resume) there.
    const on = playingOnFor(item.id);
    const words = on ? wordsOn(on, item.title ?? 'it') : null;
    const playingOn = on ? {
      // The row's own line says where ("On Office Screen"); the button is the verb.
      // While a pause or resume there is open, its words ("Pausing Office…").
      onLine: on.cue ?? `On ${on.name}`,
      text: words.text,
      paused: on.paused,
      pauses: on.pauses,
      toggleLabel: words.label,
      onToggle: () => press(on, item.id),
      deviceId: on.deviceId,
    } : null;
    // Item 7: the ⋯ entries and their words, from the one table.
    // Smart long lists: four verbs first, the rest behind the menu's More.
    const menu = withIcons(splitItemMenu(itemMenuEntries({
      surface: 'row',
      kind: menuItemKind({ collection: isContainer(item), show: isShowItem(item), reading: readingOf(item), game: isGame(item), games: holdsGames(item) }),
      shuffle: offersShuffle(item),
      verbs: verbsOf(item),
      where: { elsewhere, short, sentence: where.source === 'ask' ? null : sentence, read },
      playingOn: on,
      favourite: favourites.has(item.id),
      keep: phoneKeeps.forItem(item).entries,
      displayable: putOnDisplay.offers(item),
      windows,
    })));
    // Item 6: this row's ▶ alone spins while its start is in flight.
    return { menu, onMenuMore: logRowMenuMore, playingOn, playBusy: isStarting(item.id) };
  }, [isStarting, destinationFor, playingOnFor, press, favourites, phoneKeeps, putOnDisplay, read, windows]);
  const screenFor = useCallback((item) => playingOnFor(item?.id)?.deviceId ?? null, [playingOnFor]);
  return { rowExtrasFor, screenFor };
}

export function useRowLabels() {
  const { continueFor } = useCollectionContinue();
  const { startingOnFor } = useStartingOn();
  const { destinationFor } = usePlayDestination();
  const { rowExtrasFor, screenFor } = useRowExtras();
  const pick = usePickFor();
  const rowLabelsFor = useCallback((item) => {
    if (!item) return null;
    // PLAY.1a/AC5: while its start is in flight the item itself says so.
    const extras = rowExtrasFor(item);
    const subtitle = startingOnFor(item.id) ?? extras.playingOn?.onLine ?? undefined;
    if (isShowItem(item)) return { playOn: `${sendVerbOf(item)} on…`, subtitle, menu: extras.menu, onMenuMore: extras.onMenuMore, playingOn: extras.playingOn };
    // Something to read has no ▶, nor has a console: the row opens it.
    if (readingOf(item) || holdsGames(item)) return { read: true, playOn: `${sendVerbOf(item)} on…`, subtitle, menu: extras.menu, playingOn: extras.playingOn };
    const where = destinationFor(item);
    const { short, sentence } = itemLabels(item, where);
    const elsewhere = where.targetIds.length > 0;
    const title = item.title ? itemLabels(item, where, { title: item.title }).sentence : sentence;
    const named = {
      playTitle: title,
      // Asking ("Play on…") already has its own menu item: Play Now keeps its name.
      playNow: where.source === 'ask' ? null : sentence,
      playHere: elsewhere ? `${verbsOf(item).verb} here` : null,
      playOn: `${sendVerbOf(item)} on…`,
      playElsewhere: elsewhere,
      playIconOnly: true,
      // The ▶ offers the destination list on a right-click or hold (the
      // surface wraps it, search/PlayChoice.jsx), Continue rows included.
      playChoice: true,
      playAsks: where.source === 'ask',
      queueWhere: elsewhere ? short : null,
      subtitle,
      ...extras,
      // Searching for one device: the row says so in words, and offers no other.
      ...(pick ? { playIconOnly: false, playChoice: false, playingOn: null } : {}),
    };
    // A game's ▶ opens the question which screen, and whose game: there is no list to hold it for, and no Play here.
    if (isGame(item)) return { ...named, playChoice: false, playHere: null, play: pick ? sentence : short };
    if (isContainer(item)) {
      // The spoken name starts with the words on the button (label in name):
      // "Continue S2E7 on Office Screen", "Play Bluey here".
      const cont = continueFor(item)?.label ?? null;
      const where = elsewhere ? ` on ${short}` : ' here';
      return { ...named, play: cont ?? (pick ? sentence : short), playIconOnly: !cont && !pick, playTitle: cont ? `${cont}${where}` : title };
    }
    return { ...named, play: pick ? sentence : short };
  }, [continueFor, startingOnFor, rowExtrasFor, destinationFor, pick]);
  return { rowLabelsFor, continueFor, screenFor };
}

export default useRowLabels;
