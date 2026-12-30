import { ChapterContext } from '../../../../../__capabilities/playback/browser/chapters.mjs';
// browse/useHomeTiles.jsx
// The items of Today and of Favourites as tiles: what each says of itself, its one
// tap rule (the picture opens, ▶ plays where its name says) and its ⋯ menu.
import React, { useMemo, useRef } from 'react';
import { HomeTile } from "./HomeTile.jsx";
import { collapseEditions, editionsLabel, progressPercent, tileName } from "./tilePresentation.js";
import { kindLabel } from "../../../../../__capabilities/content-catalog/browser/kind-labels.mjs";
import { toItem, formatLeft, spotLine, differingSpots, whereLine, playedAtLabel } from "../household/householdModel.js";
import { useFavourites } from "../household/useHousehold.js";
import { useItemVerbs } from "../household/useItemVerbs.jsx";
import { useStartingOn } from "../cast/useStartingOn.js";
import { usePlayDestination } from "../habits/usePlayDestination.js";
import mediaLog from "../logging/mediaLog.js";

function tileTestId(rowId, id) {
  return `home-tile-${rowId}-${id}`;
}

/**
 * The ONE muted meta line under a tile: the most useful fact. Carry on is
 * "time left · where" (real data) or "Next episode"; an edition group says how
 * many editions it stands for.
 */
export function tileMeta(rowId, item, entry, nameFor, { editionCount = 1 } = {}) {
  const editions = editionsLabel(editionCount);
  if (editions) {
    const base = tileMeta(rowId, item, entry, nameFor, { editionCount: 1 });
    return typeof base === 'string' && base ? `${base} · ${editions}` : editions;
  }
  if (rowId === 'carry-on') {
    if (item.reason === 'next-episode' || entry?.reason === 'next-episode') return 'Next episode';
    const source = entry ?? item;
    // A book or series (Continue listening's row, lookup spec §13): its current
    // part and the time left in the whole book.
    if (source?.playContentId && Number.isFinite(source.remainingSec)) {
      const part = source.partIndex && source.partCount ? `Part ${source.partIndex} of ${source.partCount}` : null;
      return [part, formatLeft(0, source.remainingSec)].filter(Boolean).join(' · ') || 'In progress';
    }
    const spots = differingSpots(entry);
    // FIND.10a/AC4: screens holding different spots show each one (a short line per spot).
    if (spots.length > 1) return spots.slice(0, 2).map(spot => spotLine(spot, nameFor));
    const line = [formatLeft(source.playhead, source.duration), whereLine(source, nameFor)].filter(Boolean).join(' · ');
    return line || 'In progress';
  }
  // A favourite show names its next part (its Continue is in the ⋯ menu).
  if (rowId === 'favourites' && item.continue?.title) return `Next: ${item.continue.title}`;
  // A pick says why it is offered, in one line.
  if (rowId === 'picks') return item.reason?.text ?? null;
  return null;
}

/**
 * What an episode or a track belongs to ("Mega Man · Season 1"), shown small
 * over its title: a part's own name rarely says what it is a part of. A pick
 * on a section's own page has its kind there instead ("Film", "Album").
 */
export function tileContext(item) {
  const line = [item?.grandparentTitle, item?.parentTitle]
    .filter((part) => typeof part === 'string' && part.trim())
    // One that goes by its show does not say it twice.
    .filter((part) => part.trim() !== tileName(item))
    .filter((part, i, all) => all.indexOf(part) === i)
    .join(' · ');
  return line || null;
}

// The day words playedAtLabel leads with; under a day's heading they are left out.
const DAY_WORDS = /^(Today|Yesterday) /;

/**
 * When the household last had it on ("Today 5:31 PM"); a next episode says
 * when the one before ended. `short` leaves the day out ("5:31 PM") for a row
 * that sits under its day's heading.
 */
export function tileWhen(entry, { short = false, now = new Date() } = {}) {
  if (!entry) return null;
  const trim = (label) => (short && label ? label.replace(DAY_WORDS, '') : label);
  const played = trim(playedAtLabel(entry.lastPlayed, now));
  if (played) return played;
  const before = entry.reason === 'next-episode' ? trim(playedAtLabel(entry.afterPlayedAt, now)) : null;
  return before ? `Last one ${before}` : null;
}

// The opened Carry on's groups, newest first.
export const CARRY_DAYS = Object.freeze(['Today', 'Yesterday', 'This week', 'Earlier']);

/** The group a Carry on entry sits under in the opened section: the day it was last on. */
export function tileDay(entry, now = new Date()) {
  const label = entry
    ? playedAtLabel(entry.lastPlayed, now) ?? (entry.reason === 'next-episode' ? playedAtLabel(entry.afterPlayedAt, now) : null)
    : null;
  if (!label) return 'Earlier';
  const day = DAY_WORDS.exec(label);
  if (day) return day[1];
  return /\d:\d\d/.test(label) ? 'This week' : 'Earlier';
}

/** The items of one row of the start page's answer. */
export function rowItems(suggestions, id) {
  const rows = Array.isArray(suggestions?.rows) ? suggestions.rows : [];
  return rows.find(row => row?.id === id)?.items ?? [];
}

/**
 * @param {{carryOn: Object|null, section?: string|null}} options - the household's carry-on answer;
 *   `section`: the one section the page shows whole
 */
export function useHomeTiles({ carryOn, section = null }) {
  const favourites = useFavourites();
  const { run: runVerb, overlays, nameFor } = useItemVerbs();
  // What was started from this page, here or on a device: the reader's own plays.
  const started = useRef(new Set());
  const startedHere = (id) => started.current.has(id);
  const run = (kind, item, from) => {
    if (/^(play|continue)/.test(kind) && item?.id) started.current.add(item.id);
    return runVerb(kind, item, from);
  };
  const { labelsFor, destinationFor } = usePlayDestination();
  const { startingOnFor } = useStartingOn();
  // The tile's ▶ names its screen, the same words the detail page's Play uses.
  const playLabelFor = (item, title) => labelsFor(item, { verb: `Play ${title}` }).sentence;
  const carryById = useMemo(() => new Map((carryOn?.items ?? []).map(entry => [entry.contentId, entry])), [carryOn]);

  const playWordsFor = (item) => labelsFor(item, { verb: 'Play' }).sentence;
  const tileFor = (rowId, raw, group = null, position = null, { large = false, quick = null, when = 'full' } = {}) => {
    const item = toItem(raw);
    if (!item) return null;
    // Where the tap was, for the play's context (media tech doc, "The item channel").
    const entryPoint = { point: 'home', section: rowId, position };
    const title = tileName(raw);
    const spoken = title ?? 'this';
    const entry = carryById.get(item.id) ?? null;
    const favourite = favourites.has(item.id);
    const testId = tileTestId(rowId, item.id);
    const cont = raw.continue?.contentId ? { id: raw.continue.contentId, title: raw.continue.title ?? null, itemType: 'leaf' } : null;
    const editionItems = group && group.editions.length > 1 ? group.editions.map(toItem).filter(Boolean) : null;
    const percent = progressPercent(raw.percent ?? entry?.percent ?? null, (entry ?? raw).finished === true);
    return (
      <HomeTile
        key={item.id}
        item={item}
        title={title}
        size={large ? 'large' : 'normal'}
        layout={large ? 'lead' : 'row'}
        context={tileContext(raw) ?? tileContext(entry) ?? (section && rowId === 'picks' ? kindLabel(raw) : null)}
        when={section && when !== 'none' ? tileWhen(entry, { short: when === 'short' }) : null}
        playWords={playWordsFor(item)}
        quick={quick ? quick(item) : null}
        testId={testId}
        chapter={rowId === 'carry-on' && <ChapterContext item={entry ?? raw} seconds={entry?.playhead ?? raw.playhead} />}
        meta={startingOnFor(item.id) ?? tileMeta(rowId, raw, entry, nameFor, { editionCount: group?.editions.length ?? 1 })}
        progress={percent}
        // A tile's picture is a look: it opens the item (or its list). The ▶
        // disc is the one deliberate play, aimed where it says.
        onPicture={() => run('open', item, { entry, via: 'tile' })}
        pictureLabel={`Open ${spoken}`}
        onPlay={() => run('playNow', item, { entry, entryPoint })}
        onPlayOn={(targetIds) => run('playNow', item, { entry, entryPoint, targetIds })}
        playAsks={destinationFor(item).source === 'ask'}
        playLabel={playLabelFor(item, spoken)}
        playElsewhere={destinationFor(item).targetIds.length > 0}
        onVerb={kind => (kind === 'continue' && cont ? run('playNow', cont, { entryPoint }) : run(kind, item, { entry, entryPoint }))}
        favourite={favourite}
        watched={entry ? entry.finished === true : null}
        removable
        editions={editionItems}
        onEdition={(edition) => { mediaLog.tileEditionOpened({ contentId: edition.id, editions: group?.editions.length ?? 1 }); run('open', edition); }}
        continueLabel={cont ? `Continue ${cont.title ?? ''}`.trim() : null}
      />
    );
  };

  const tilesFor = (rowId, items, { firstLarge = false } = {}) =>
    collapseEditions(items, { idOf: raw => raw?.contentId ?? raw?.id, collapse: rowId !== 'carry-on' })
      .map((group, position) => tileFor(rowId, group.entry, group, position, { large: firstLarge && position === 0 }))
      .filter(Boolean);
  return { tileFor, tilesFor, carryById, run, startedHere, overlays, nameFor, favourites, destinationFor };
}
