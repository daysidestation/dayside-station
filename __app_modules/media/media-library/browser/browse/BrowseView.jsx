// frontend/src/modules/Media/browse/BrowseView.jsx
// Hierarchical catalog browse over the List API. Containers drill (whole row
// navigates); a playable row OPENS its detail page (a look) and plays only
// from its own trailing ▶ icon, named for where it plays ("Play <title> on
// Office Screen" — habits/playDestination.js); the header says where once. List-API
// containers are addressed by id, not accumulated path, so the breadcrumb is
// the pages it was reached through, then its own label — never a raw id.
//
// Browse headers (owner report 2026-11-27): a page for a person, show,
// season, album or collection opens with BrowseHeader — picture, parent chip,
// facts, the summary, and the info view's own row of play controls. The page
// reads its own info (`GET /api/v1/info`), so a page opened by its address
// gets the same header and a breadcrumb of the content's parents; the
// breadcrumb never names the app area the person came from, and never shows
// a raw id. A show with one season lists that season's episodes at once.
// Container rows (and the parent chip) are prefetched on hover or focus.
//
// Task 15 (spec D6 addendum): a container tap ALWAYS browses (Task 14) —
// that decision only pays off if browsing in costs the user nothing over
// playing on tap. `containerItem` (forwarded by whichever caller opened this
// specific container — useContentDispatch's dispatch(), or this component's
// own nested-drill handler below) carries the tapped item along, so a
// container-level browse view opens with a Play / Shuffle / Queue header
// (icons, not unicode glyphs — see Task 16), all three acting on the WHOLE
// container; Play names where it plays, like every other ▶. Root/category
// browse levels (Today's source/mediaType cards, the menu's Catalog)
// never pass a containerItem, so the header stays absent there — nothing
// single to play.
//
// Index pages (2026-12-26): a source whose rows are libraries lists them by kind,
// the kind's lead library first and larger, then one line that leads to the other
// sources' own page ("Other sources", the path `sources`): a table by what they are
// for, ending with the names of the ones that hold nothing. See shelfModel.js.
//
// A shelf of the Catalog (`shelf`, its key) is a page of the same rows, read from
// `GET /api/v1/library/shelf/<key>`: its name, Play for the one source it is made
// of, and its panels (Collections, All, …). The panel is kept with the page and not
// in its address. An address with a library's section number ends at its shelf.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Tabs, Text, Stack, Title } from '@mantine/core';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { useMediaQuery } from '@mantine/hooks';
import { PlainButton } from "../shared/PlainButton.jsx";
import { useEnded } from "../shared/waits.jsx";
import { READ_WAIT_MS, useOverdue } from "../fleet/useConnection.js";
import { IconChevronLeft, IconChevronRight } from '@tabler/icons-react';
import { useListBrowse } from "./useListBrowse.js";
import { useNav } from "../shell/NavProvider.jsx";
import { AREA_LABEL } from "../shell/navContext.js";
import { askKind, useContentDispatch } from "../search/useContentDispatch.js";
import { containerLaunch } from "../lib/mediaPlayContext.js";
import { isContainer } from "../../../../../__capabilities/content-catalog/browser/combobox-state.mjs";
import getLogger from "../../../../../frontend/src/lib/logging/Logger.js";
import { SectionSlot } from '../shared/SectionSlot.jsx';
import { Button } from '@/lib/ui/Button.jsx';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';
import { useRetryRegion } from '@/lib/ui/useRetryRegion.js';
import { StateMessage } from '@/lib/ui/states.jsx';
import { ResultRow } from "../../../../../__capabilities/content-catalog/browser/result-row.mjs";
import { useRowExtras } from "../search/useRowLabels.js";
import { ItemDestinationPicker } from "../actions/ItemDestinationPicker.jsx";
import { holdsGames, isGame } from "../cast/gameTargets.js";
import { PlayChoice } from "../search/PlayChoice.jsx";
import { sourceIconComponent, sourceIconFor, dedupeSourceRows } from "./sourceIcons.jsx";
import { formatDuration, sourceRootPresentation } from "../search/resultPresentation.js";
import { ActionMenu } from "@/lib/ui/ActionMenu.jsx";
import { useHouseholdResultActions } from "../household/useHouseholdResultActions.js";
import { usePlayDestination } from "../habits/usePlayDestination.js";
import { useContentInfo } from "./useContentInfo.js";
import { NotFoundView } from "../shell/NotFoundView.jsx";
import { BrowseHeader, BrowseHeaderShape } from "./BrowseHeader.jsx";
import { ListingShape, LettersShape, RecentShape, RECENT_COVERS, RECENT_ROWS } from "./ListingShape.jsx";
import { BrowseLook } from "./BrowseLook.jsx";
import { CoverArtSet } from "../shared/CoverArtSet.jsx";
import { CoverArt } from "../shared/CoverArt.jsx";
import { focusOnArrival, trackKeyboardModality } from '@/lib/ui/keyboardModality.js';
import { ReadingLetters } from "./LetterIndex.jsx";
import { coverFrameOf, coverLine, expectedFrame } from "./coverGrid.js";
import { LongRows } from "./LongRows.jsx";
import { findScrollHost, firstThat } from "./scrollRows.js";
import { letterIndexPathOf, letterOfRows, letterPageOf, letterPathOf, letterStarts, lettersOf, USUAL_LETTERS } from "./letterIndex.js";
import { prefetchBrowse, prefetchShelf } from "./prefetchBrowse.js";
import { TabRow, TabRowShape } from "./DisplayTabs.jsx";
import { OVERVIEW_URL, mayHavePanels, playIdOf, sectionPathOf, shelfByKey, shelfOfSection, shelfOfSource } from "../catalog/overview.js";
import { ancestorsOf, contentIdFromPath, episodeSubtitle, headerSummary, isEpisodePage, onlyChildIsSelf, pathFor, sectionsFor, soleSeasonOf, unwatchedCount, watchState, watchedSubtitle } from "./browseHeaderModel.js";
import { useUnwatchedCount, unwatchedLine } from "./unwatchedCounts.js";
import { TopMoreList } from '@/lib/ui/TopMore.jsx';
import { FEATURED_SOURCE, OTHER_SOURCES_PATH, countLabel, groupLibraries, groupSources, isEmptyShelf, isLibraryIndex, isPagesOnly, isShelfRow, orderSources, recentPathOf, sampleLine, sourceOf, wholeShelf } from "./shelfModel.js";
import { readingOf } from "../lib/reading.js";
import { itemLabels, playHint, sendVerbOf } from "../shared/itemVerbs.js";
import { titleProps } from '../household/titleAt.js';
import { knownShelf, openedShelf, useShelfRows, useShelfSummaries, useShelvesReader } from "./shelfSummaries.js";
import { browseListUrl, sectionOfPath } from "./browsePath.js";
import { useLoadingRegion } from '@/lib/ui/useLoadingRegion.js';
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { ReadSlot, Refused } from '../shared/ReadSlot.jsx';
import { cannotSee, refusalOf } from '../shared/refusal.js';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { LibraryGroups, LibraryGroupsShape, OtherSourcesLink, ShelfCountShape, SourceGroups, OTHER_SOURCES_FOCUS_ID } from "./ShelfIndex.jsx";
import { kindLabel } from "../../../../../__capabilities/content-catalog/browser/kind-labels.mjs";
import "../today/Today.scss";
import "./Browse.scss";

// Heard from the start, so the first page a person arrives on knows whether they came by a key.
trackKeyboardModality();

// A numbered list this short is all on its first page: two columns on a wide screen.
const TWO_COLUMN_ROWS = 50;
// A person page shows this many of each kind before "More (k)".
const SECTION_SHOWN = 10;
import { sourceLabel } from "../../../../../__capabilities/content-catalog/browser/source-labels.mjs";
import mediaLog from "../logging/mediaLog.js";

const LISTABLE_TYPES = new Set(['season', 'collection']);

/**
 * A row's subtitle, plus "3 unwatched" / "All watched" on a show or season
 * row (household progress, `unwatchedCounts.js`).
 */
function RowSubtitle({ row, base }) {
  const line = unwatchedLine(useUnwatchedCount(row));
  return <>{[base, line].filter(Boolean).join(' · ')}</>;
}

/** Inside a show the library name says nothing: "Season · 52 episodes". */
export function withoutLibrary(row) {
  if (!row?.metadata?.librarySectionTitle && !row?.librarySectionTitle) return row;
  const { librarySectionTitle, ...metadata } = row.metadata ?? {};
  return { ...row, librarySectionTitle: undefined, metadata };
}

/**
 * List rows do not carry their library; the page does. A row under an
 * audiobook page is then named an Audiobook, not a Song (kindLabel).
 */
export function inLibraryOf(row, page) {
  const section = page?.metadata?.librarySectionTitle;
  if (!section || row?.metadata?.librarySectionTitle) return row;
  return { ...row, metadata: { ...(row.metadata ?? {}), librarySectionTitle: section } };
}
/**
 * The featured source's own page ends as the root does: the line that leads
 * to the other sources, naming those that hold something. It reads the root's
 * list and the sources' summaries (kept from the root when the person came
 * from there).
 */
function OtherSourcesFoot({ onOpen }) {
  const root = useShelfRows(browseListUrl('', { take: 50 }));
  const rest = useMemo(
    () => orderSources(dedupeSourceRows(root.items ?? [])).filter((row) => sourceOf(row) && sourceOf(row) !== FEATURED_SOURCE),
    [root.items],
  );
  const summaries = useShelfSummaries(rest);
  if (!rest.length) return null;
  const names = rest.filter((row) => { const summary = summaries[String(row.id ?? row.itemId)]; return summary && !summary.failed && !isEmptyShelf(summary); })
    .map((row) => sourceRootPresentation(row).title);
  return <OtherSourcesLink names={names} settled={rest.every((row) => summaries[String(row.id ?? row.itemId)])} onOpen={() => onOpen(rest.length)} />;
}

/** A page worth a header: a container by the shared predicate, or a season/collection. */
function headerWorthy(item) {
  if (!item) return false;
  const type = item.type ?? item.metadata?.type;
  // A library's info names it a container only by its category.
  // A page read by its address may say only that it lists (a hymnbook).
  return isContainer(item) || LISTABLE_TYPES.has(type) || item.metadata?.category === 'container'
    || (Array.isArray(item.capabilities) && item.capabilities.includes('listable'));
}

/**
 * A list whose rows all carry one picture (an album's tracks, a hymnbook's
 * hymns): the page's header shows that picture once, and each row leads with
 * its number in its place.
 */
export function numberedList(items) {
  if (!Array.isArray(items) || items.length < 2) return false;
  const picture = items[0]?.thumbnail;
  return !!picture && items.every((row) => row.itemType !== 'container' && row.thumbnail === picture
    && Number(row.itemIndex ?? row.metadata?.itemIndex) > 0);
}

/** How many pictured rows still count as a handful. */
const FEW_ROWS = 6;
export function fewRows(items) {
  return Array.isArray(items) && items.length > 0 && items.length <= FEW_ROWS && items.every((row) => !!row.thumbnail);
}

/** What a row says of itself in a sentence, for the wide page's third column. */
export function aboutLine(row) {
  const text = row?.episodeDescription ?? row?.metadata?.summary ?? row?.tagline ?? null;
  return typeof text === 'string' && text.trim() ? text.trim() : null;
}

const NO_ITEMS = [];

function splitPath(path) {
  if (!path) return [];
  return String(path).split('/').filter(Boolean);
}

export function naturalBrowseOrder(items) {
  const numeric = (item, names) => {
    for (const name of names) {
      const value = item?.[name] ?? item?.metadata?.[name];
      if (Number.isFinite(Number(value))) return Number(value);
    }
    return null;
  };
  return (items ?? []).map((item, arrival) => ({ item, arrival })).sort((a, b) => {
    const aSeason = numeric(a.item, ['seasonNumber', 'parentIndex', 'season']) ?? 0;
    const bSeason = numeric(b.item, ['seasonNumber', 'parentIndex', 'season']) ?? 0;
    if (aSeason !== bSeason) return aSeason - bSeason;
    const aPart = numeric(a.item, ['episodeNumber', 'trackNumber', 'index', 'itemIndex', 'number']);
    const bPart = numeric(b.item, ['episodeNumber', 'trackNumber', 'index', 'itemIndex', 'number']);
    if (aPart != null && bPart != null && aPart !== bPart) return aPart - bPart;
    return a.arrival - b.arrival;
  }).map(({ item }) => item);
}

/** A page of the Catalog under its first one. Another reader gets a page of their own. */
export function BrowseView(props) {
  const reader = useShelvesReader();
  const section = props.shelf ? null : sectionOfPath(props.path);
  const [first, ...under] = splitPath(props.path);
  const source = !props.shelf && !section && !under.length && first !== OTHER_SOURCES_PATH ? first : null;
  const Page = section || source ? SectionPage : BrowsePage;
  return <Page key={`${reader} ${section ?? source ?? props.shelf ?? ''}`} section={section} source={source} {...props} />;
}

/** A library by its section number, or a whole source by its name: the shelf made of it alone, else the folder it is. */
function SectionPage({ section, source, ...props }) {
  const overview = useShelfRows(OVERVIEW_URL);
  const wide = useMediaQuery('(min-width: 1200px) and (hover: hover)', false, { getInitialValueInEffect: false }) === true;
  const { push } = useNav();
  const shelf = section ? shelfOfSection(overview.data, section) : shelfOfSource(overview.data, source);
  // Decided once: shelves that come late do not take away a folder already open.
  const [folder, setFolder] = useState(false);
  const isFolder = folder || (overview.settled && !shelf);
  if (isFolder && !folder) setFolder(true);
  const shelfKey = isFolder ? null : shelf?.key ?? null;
  useEffect(() => {
    if (!shelfKey) return;
    const { path, label, containerItem, take, modifiers, ...kept } = props;
    mediaLog.browseSectionShelf({ section: section ?? source, shelf: shelfKey });
    // Its rows were the whole library: a way back to one of them needs the panel that has it.
    push('catalog', { ...kept, shelf: shelfKey, label: shelf.title, panel: kept.focusedId ? 'all' : null }, { replaceEntry: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shelfKey]);
  const Shape = useMemo(() => () => <ListingShape covers="tall" library indexed all="All" wide={wide} />, [wide]);
  if (isFolder) return <BrowsePage {...props} />;
  return (
    <Stack role="region" aria-label="Browse results" aria-busy="true" data-testid="browse-view" className="browse-view" gap="md">
      <DataSlot componentId="BrowseView.SectionPage" regionId="content" name="this list" data-testid="browse-view-loading" outcome="loading" placeholder={Shape} />
    </Stack>
  );
}

function BrowsePage({
  path = '', shelf = null, panel = null, label, modifiers, containerItem = null, take = 50,
  breadcrumbs = [], scrollTop = 0, focusedId = null, focusedAt = null, loadedCount = 0,
}) {
  // Only a container id (source/localId) can be a season/playlist the router
  // would wrap as one tile; the root and a source's own root list as-is.
  const pageId = contentIdFromPath(path);
  // Which page this is, for what is remembered of it while it is open.
  const place = shelf ? `shelf ${shelf} ${panel ?? ''}` : path;
  // The page's own info: the header's words, and the breadcrumb of a page
  // opened by its address. Read ahead by prefetchBrowse on hover.
  const { info: pageInfo, loading: infoLoading, error: pageInfoError } = useContentInfo(pageId);
  // The header does without what never comes; the list under it has its own message.
  const infoOverdue = useOverdue(infoLoading, pageId, READ_WAIT_MS);
  const pageInfoLoading = infoLoading && !infoOverdue;
  // A show with exactly one season lists that season (one tap fewer).
  const [soleSeason, setSoleSeason] = useState(null);
  const soleSeasonPath = soleSeason?.forPath === path ? soleSeason.path : null;
  // The other sources' page reads the root's list: it is the root without the featured source.
  const isSources = splitPath(path).join('/') === OTHER_SOURCES_PATH;
  const listPath = isSources ? '' : (soleSeasonPath ?? path);
  const listModifiers = useMemo(
    () => (/^\/?[^/]+\/[^/]+/.test(String(listPath)) ? { ...modifiers, expand: true } : modifiers),
    [listPath, modifiers],
  );
  const retryButtonRef = useRef(null);
  const appendFocusRef = useRef(null);
  const rememberAppendFocus = React.useCallback((added) => {
    if (retryButtonRef.current?.matches(':focus')) {
      const first = added[0];
      appendFocusRef.current = { place, id: first?.id ?? first?.itemId };
    }
  }, [place]);
  // Rows put above those shown must not move them: where the row with focus stands, or else the first in view, is
  // noted and set right again. (The rows of a grid fall into other lines when a letter's heading comes above them.)
  const heldRowRef = useRef(null);
  const holdRows = React.useCallback(() => {
    const host = findScrollHost(rootRef.current);
    const rows = host ? rootRef.current.querySelectorAll('[data-look-id]') : [];
    const box = host?.getBoundingClientRect();
    const held = host && document.activeElement?.closest('[data-look-id]');
    const at = held && rootRef.current.contains(held) ? held.getBoundingClientRect() : null;
    const row = at && at.bottom > box.top && at.top < box.bottom ? held : rows[firstThat(rows, (one) => one.bottom > box.top)];
    heldRowRef.current = row ? { row, top: row.getBoundingClientRect().top } : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const list = useListBrowse(
    listPath, { modifiers: listModifiers, take, initialTake: loadedCount, focusedId, focusedAt, shelf, panel, onPageAppended: rememberAppendFocus, onRowsAbove: holdRows },
  );
  useEffect(() => { if (!shelf) openedShelf(browseListUrl(path)); }, [shelf, path]);
  // What the shelf is and which panels it has: kept while another panel is read.
  const shelfFacts = list.shelf ? list : list.previousHeader;
  const shelfTile = shelf ? shelfByKey(knownShelf(OVERVIEW_URL), shelf) : null;
  const panels = shelfFacts?.panels ?? NO_ITEMS;
  const openPanel = (list.shelf ? list.panel : null) ?? panel ?? shelfFacts?.panel ?? null;
  // `unread`: how many rows stand above the first of these, on their way.
  const { items: rawItems, start: unread = 0, total, loading, error, loadingMore = false, appendError, loadMore, reload, answered, incomplete } = list;
  const items = useMemo(() => {
    // A shelf's rows are in the order the server chose for it.
    const rows = shelf ? rawItems : dedupeSourceRows(naturalBrowseOrder(rawItems));
    return isSources ? orderSources(rows) : rows;
  }, [rawItems, isSources, shelf]);
  // The other sources are the ones that are not the Catalog's own shelves.
  const featuredRow = useMemo(() => (isSources ? items.find((row) => sourceOf(row) === FEATURED_SOURCE) ?? null : null), [isSources, items]);
  const summaries = useShelfSummaries(items);
  const [oneShot, setOneShot] = useState(null);
  const { push, replace, nameEntry } = useNav();
  const { dispatchLeafVerb, playContainerAsQueue } = useContentDispatch();
  const { extraActions, runHousehold } = useHouseholdResultActions();
  const { destinationFor } = usePlayDestination();
  // Addendum items 5–7: the ⋯ entries (one table), "On <screen>" and the
  // pressed ▶'s own spinner come from the same row labels search uses.
  const { rowExtrasFor, screenFor } = useRowExtras();
  // A row's ▶ is an icon named for where it plays (the header states the
  // destination once); a right-click or long press on it opens the
  // destination list for that one play (search/PlayChoice.jsx).
  const playRowOn = (row, from, targetIds) => {
    const id = row.id;
    const rowIsContainer = row.itemType === 'container';
    if (rowIsContainer) playContainerAsQueue(id, row, { ...from, targetIds });
    else dispatchLeafVerb('playNow', id, row, { ...from, targetIds });
  };
  const rowLabelsFor = (row, from) => {
    const shared = rowExtrasFor(row);
    // Something to read has no ▶, nor has a console: the row opens it.
    if (readingOf(row) || holdsGames(row)) return { read: true, playOn: `${sendVerbOf(row)} on…`, menu: shared?.menu ?? null, onMenuMore: shared?.onMenuMore ?? null, playingOn: shared?.playingOn ?? null };
    const where = destinationFor(row);
    // The page knows its library: a track on a book's page is listened to.
    const named = inLibraryOf(row, headerItem);
    const { short, sentence } = itemLabels(named, where);
    const elsewhere = where.targetIds.length > 0;
    return {
      playElsewhere: elsewhere,
      play: short,
      playIconOnly: true,
      playHint: playHint(named, where),
      playTitle: row.title ? itemLabels(named, where, { title: row.title }).sentence : sentence,
      wrapPlay: (button) => (
        <PlayChoice item={row} asks={where.source === 'ask'} enabled={!shared?.playBusy}
          onPlayOn={(targetIds) => playRowOn(row, from, targetIds)}
          onChooseSeveral={() => setOneShot({ kind: 'playOn', item: row, ...from })}>
          {button}
        </PlayChoice>
      ),
      playNow: where.source === 'ask' ? null : sentence,
      playHere: elsewhere && !isGame(row) ? itemLabels(named, null).sentence : null,
      queueWhere: elsewhere ? short : null,
      menu: shared?.menu ?? null,
      onMenuMore: shared?.onMenuMore ?? null,
      playingOn: shared?.playingOn ?? null,
      playBusy: !!shared?.playBusy,
    };
  };
  const log = useMemo(() => getLogger().child({ component: 'browse-view' }), []);
  const listWait = useEnded(dataOutcome({ data: loading || error ? null : items, loading, error, isEmpty: () => false }), reload, { of: place });
  const outcome = listWait.outcome === 'loaded' && !items.length ? 'empty' : listWait.outcome;
  // Only the list runs the fade clock. Decorative siblings share its start.
  const [appeared, setAppeared] = useState(false);
  if (appeared && outcome !== 'loading') setAppeared(false);
  const holdShelf = shelf && !shelfFacts && !appeared;
  const timing = useLoadingRegion('BrowsePage', 'content', outcome, 'api', false, place);
  useLoadingRegion('BrowsePage', 'content', list.refreshing ? 'loading' : list.refreshFailed ? 'failed' : loading ? 'cancelled' : outcome, 'refresh', false, place);
  const { regionProps, retry } = useRetryRegion(listWait.retry, listWait.outcome === 'loading');
  const rootRef = regionProps.ref;
  const sentinelRef = useRef(null);
  const restoredEntryRef = useRef(null);

  // Never a raw id: the caller's label, else the page's own title, else the
  // source's name ("Movies & TV"); "…" while the title is on its way.
  const segments = splitPath(path);
  // A library's jump index (letterIndex.js): the library's own letters, and the page of one of them.
  // A shelf made of one library has them on the panel that lists it whole.
  const libraryPath = !shelf ? segments.join('/') : !panels.length || openPanel === 'all' ? sectionPathOf(shelfFacts?.shelf) ?? '' : '';
  const letterPage = letterPageOf(libraryPath);
  const letterIndexPath = letterPage?.indexPath ?? letterIndexPathOf(libraryPath);
  const letterShelf = useShelfRows(letterIndexPath ? browseListUrl(letterIndexPath, { take: 50 }) : null);
  const letters = useMemo(() => lettersOf(letterShelf.items), [letterShelf.items]);
  const crumbLabel = shelf ? shelfFacts?.shelf.title ?? label ?? shelfTile?.title ?? '…' : letterPage ? letterPage.letter : label ?? pageInfo?.title ?? (isSources ? 'Other sources'
    : segments.length === 1 ? (sourceLabel(segments[0]) ?? segments[0]) : '…');

  const pageTitle = crumbLabel === '…' ? null : crumbLabel;
  useEffect(() => { nameEntry?.(pageTitle, shelf); }, [nameEntry, pageTitle, shelf, panel]);

  // The header item: the page's info once read, else the tapped row it was
  // opened from. Root/category levels have neither, so no header there.
  const headerItem = useMemo(() => {
    if (!pageId) return null;
    const base = pageInfo ? { ...(containerItem ?? {}), ...pageInfo, id: pageId } : (containerItem ? { ...containerItem, id: containerItem.id ?? pageId } : null);
    return headerWorthy(base) ? base : null;
  }, [pageId, pageInfo, containerItem]);
  const isContainerView = !!headerItem;
  const titled = !isContainerView && segments.length < 2;
  // A source's own page ("Sing-along"): its title line, then the header's row
  // of controls for the whole source (Play, Shuffle, More), which its row on
  // an index page then need not carry. The source is the row it was opened
  // from, else its row in the root's list.
  const sourceSegment = segments.length === 1 && !isSources ? segments[0] : null;
  const tappedSource = sourceSegment && sourceOf(containerItem) === sourceSegment ? containerItem : null;
  const rootRows = useShelfRows(sourceSegment && !tappedSource ? browseListUrl('', { take: 50 }) : null);
  const sourceItem = useMemo(() => {
    if (!sourceSegment || isPagesOnly(sourceSegment)) return null;
    const row = tappedSource ?? (rootRows.items ?? []).find((item) => sourceOf(item) === sourceSegment);
    return row ? { ...row, id: `${sourceSegment}:`, itemType: 'container', title: sourceRootPresentation(row).title } : null;
  }, [sourceSegment, tappedSource, rootRows.items]);
  const containerId = headerItem?.id ?? null;
  // A shelf made of one source has the same row of controls, for that source.
  const shelfPlayId = shelf ? playIdOf(shelfFacts?.shelf) : null;
  const wholeItem = shelfPlayId ? { id: shelfPlayId, itemType: 'container', title: shelfFacts.shelf.title } : sourceItem;

  // A person or artist page lists its items by kind ("Books (14)").
  const sections = useMemo(() => sectionsFor(headerItem, items), [headerItem, items]);
  const headerPlayRef = useRef(null);
  // The header's unwatched count: from the listed episodes when the list is
  // complete, else the server's count for the page (long seasons, shows).
  const headerUnwatched = useUnwatchedCount(headerItem);
  // A show or season page lists episodes as "E3 · 12 min · 9 min left".
  const episodeRows = isEpisodePage(headerItem);
  // A one-file book: its single track is the book itself, so no list.
  const hideSelfList = onlyChildIsSelf(headerItem, items, total);
  const summaryText = headerSummary(headerItem, rawItems, soleSeason?.forPath === path && soleSeason.row ? [soleSeason.row] : []);

  // Breadcrumbs: the trail the person took, else (a page opened by its
  // address) the content's own parents.
  const trail = breadcrumbs.length > 0
    ? breadcrumbs
    : isSources || shelf ? [{ path: '', label: AREA_LABEL.catalog }]
    // A letter's page opened by its address sits under its library.
    : letterPage ? [{ path: letterPage.allPath, label: pageInfo?.title ?? 'Library' }]
    : ancestorsOf(pageInfo).map((a) => ({ path: pathFor(a.contentId), label: a.title }));

  useEffect(() => {
    if (soleSeasonPath || loading || error) return;
    const season = soleSeasonOf(headerItem, rawItems, total);
    const seasonId = season ? (season.id ?? season.itemId) : null;
    if (!seasonId) return;
    mediaLog.browseSoleSeason({ contentId: containerId, seasonId });
    setSoleSeason({ forPath: path, path: pathFor(seasonId), row: season });
  }, [soleSeasonPath, loading, error, headerItem, rawItems, total, containerId, path]);

  useLayoutEffect(() => {
    if (loading || !rootRef.current) return;
    const entryKey = `${place ?? ''}\u001f${scrollTop ?? 0}\u001f${focusedId ?? ''}`;
    if (restoredEntryRef.current === entryKey) return;
    const focusTarget = focusedId
      ? [...rootRef.current.querySelectorAll('[data-browse-focus-id]')]
          .find((node) => node.dataset.browseFocusId === String(focusedId))
      : null;
    // NavProvider can change the path one render before useListBrowse clears
    // the preceding path's rows. Do not spend this history entry's one-shot
    // restoration against that stale DOM or before an incomplete page finishes.
    if (focusedId && !focusTarget && (error || unread > 0 || rawItems.length < total)) return;
    restoredEntryRef.current = entryKey;
    const host = findScrollHost(rootRef.current);
    if (host) host.scrollTop = scrollTop || 0;
    // Above it only places are held yet, without the letters between them: the row itself says where to stand.
    if (host && focusTarget && unread > 0) {
      const [box, row] = [host.getBoundingClientRect(), focusTarget.getBoundingClientRect()];
      if (row.top < box.top || row.bottom > box.bottom) host.scrollTop += row.top - box.top - (box.height - row.height) / 2;
    }
    focusTarget?.focus({ preventScroll: true });
    if (focusedId && !focusTarget && document.activeElement === document.body) {
      rootRef.current.focus({ preventScroll: true });
    }
  }, [error, focusedId, items, loading, place, rawItems.length, rootRef, scrollTop, total, unread]);

  useLayoutEffect(() => {
    const held = heldRowRef.current;
    heldRowRef.current = null;
    const host = held?.row.isConnected ? findScrollHost(rootRef.current) : null;
    if (host) host.scrollTop += held.row.getBoundingClientRect().top - held.top;
  }, [rawItems, rootRef]);

  // Focus on arrival (jellyfin study rec 12): Back returns to the row you
  // left (above); otherwise a container page puts focus on its PLAY, unless
  // the person is already typing or focused somewhere on this page.
  const playFocusedForRef = useRef(null);
  useEffect(() => {
    // Back to a row: this page's Play was not focused, and the next page opened from here starts afresh.
    if (focusedId) { playFocusedForRef.current = null; return; }
    if (!isContainerView || playFocusedForRef.current === path) return;
    const play = headerPlayRef.current;
    if (!play || play.disabled) return;
    const active = document.activeElement;
    const typing = active && (active.matches?.('input, textarea, [contenteditable="true"]'));
    playFocusedForRef.current = path;
    if (typing || (active && active !== document.body && rootRef.current?.contains(active))) return;
    // The ring is the keyboard's: it waits for a key unless the person came by one (lib/ui/keyboardModality.js).
    focusOnArrival(play);
  }, [focusedId, isContainerView, path, rootRef, headerItem]);

  useLayoutEffect(() => {
    const target = appendFocusRef.current;
    appendFocusRef.current = null;
    if (!target || target.place !== place || document.activeElement !== document.body) return;
    const rows = [...(rootRef.current?.querySelectorAll('[data-browse-focus-id]') ?? [])];
    const row = rows.find(node => node.dataset.browseFocusId === String(target.id));
    (row ?? rows.at(-1) ?? rootRef.current)?.focus();
  }, [rawItems, place, rootRef]);

  React.useEffect(() => {
    const node = sentinelRef.current;
    if (!node || loading || loadingMore || appendError || unread + rawItems.length >= total || typeof IntersectionObserver === 'undefined') return undefined;
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      if (active && node.isConnected && entries.some((entry) => entry.isIntersecting)) loadMore();
    }, { root: findScrollHost(rootRef.current), rootMargin: '1200px' });
    observer.observe(node);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [appendError, unread, rawItems.length, loadMore, loading, loadingMore, rootRef, total]);

  // A picture that will not load: the row's frame shows the sign of its kind, and the log says which.
  const pictureFailed = (id) => log.warn('browse.row-picture-failed', { contentId: id });

  // This page as a step of the trail, and as the entry Back returns to.
  const here = shelf ? { shelf, panel } : { path };

  const pushFromBrowse = (view, params, focusedId) => {
    const host = findScrollHost(rootRef.current);
    // loadedCount: pages past the first exist only because the person scrolled
    // to them; Back must re-fetch that many or the focused row never returns.
    const at = shelf && focusedId ? rawItems.findIndex((row) => String(row.id ?? row.itemId) === String(focusedId)) : -1;
    const currentPatch = { ...here, scrollTop: host?.scrollTop ?? 0, focusedId, loadedCount: unread + rawItems.length, ...(at >= 0 ? { focusedAt: unread + at } : {}) };
    push(view, params, { currentPatch });
  };

  const openDetail = (id) => pushFromBrowse('item', { contentId: id }, id);

  const openContainer = (row, id) => {
    pushFromBrowse('catalog', {
      path: String(id).replace(':', '/'),
      label: sourceOf(row) ? sourceRootPresentation(row).title : row.title ?? id,
      modifiers,
      containerItem: { ...row, id },
      breadcrumbs: [...trail, { ...here, label: crumbLabel, containerItem }],
    }, id);
  };

  // A panel takes this page's place: Back leaves the shelf, and never walks through its panels.
  const openShelfPanel = (key) => {
    if (!key || key === openPanel) return;
    mediaLog.shelfPanelOpened({ shelf, from: openPanel, to: key });
    push('catalog', { shelf, panel: key, label, breadcrumbs }, { replaceEntry: true });
  };

  // The other sources' page sits under the root, wherever it was opened from.
  const openOtherSources = (count) => {
    mediaLog.listMoreExpanded({ surface: 'browse-other-sources', shown: 0, hidden: count });
    pushFromBrowse('catalog', {
      path: OTHER_SOURCES_PATH,
      label: 'Other sources',
      breadcrumbs: [{ path: '', label: AREA_LABEL.catalog }],
    }, OTHER_SOURCES_FOCUS_ID);
  };

  // One of a source's first rows, opened from the sources' table: the trail goes through the source.
  const openFirstRow = (source, item) => {
    const id = item.id ?? item.itemId;
    if (item.itemType !== 'container') { openDetail(id); return; }
    const sourceId = source.id ?? source.itemId;
    pushFromBrowse('catalog', {
      path: String(id).replace(':', '/'),
      label: item.title ?? id,
      modifiers,
      containerItem: { ...item, id },
      breadcrumbs: [...trail, { path, label: crumbLabel }, { path: pathFor(sourceId), label: sourceRootPresentation(source).title }],
    }, id);
  };

  // A letter of the jump index: its own page. From one letter to the next the
  // page is replaced, so Back returns to the whole library in one step.
  const openLetter = (letter) => {
    if (!letterIndexPath) return;
    log.info('browse.letter-opened', { from: place, letter });
    const params = { path: letterPathOf(letterIndexPath, letter), label: letter, modifiers };
    if (letterPage) push('catalog', { ...params, breadcrumbs: trail }, { replaceEntry: true });
    else pushFromBrowse('catalog', { ...params, breadcrumbs: [...trail, { ...here, label: crumbLabel, containerItem }] }, null);
  };

  const prefetchCrumb = (crumb) => (crumb.shelf ? prefetchShelf(crumb.shelf, { panel: crumb.panel }) : prefetchBrowse(contentIdFromPath(crumb.path), { modifiers }));
  const openCrumb = (crumb, index) => {
    mediaLog.browseCrumbOpened({ from: containerId, to: crumb.shelf ?? crumb.path, depth: index });
    replace('catalog', { ...crumb, breadcrumbs: trail.slice(0, index) });
  };

  const openParent = (parent) => {
    mediaLog.parentOpened({ from: containerId, to: parent.contentId, surface: 'browse' });
    pushFromBrowse('catalog', { path: pathFor(parent.contentId), label: parent.title, modifiers }, null);
  };

  // Sum of a one-book album's tracks: "Book · 2009 · 9 hr 5 min".
  const durationSeconds = useMemo(() => {
    if (!items.length || items.length !== total) return null;
    const sum = items.reduce((acc, row) => acc + (Number(row.duration ?? row.metadata?.duration) || 0), 0);
    return sum > 0 ? sum : null;
  }, [items, total]);

  // An album's tracks, a hymnbook's hymns: a number leads each row.
  const numbered = useMemo(() => numberedList(items), [items]);
  // Known by their covers: a grid (coverGrid.js).
  const covers = useMemo(() => (numbered || sections ? null : coverFrameOf(items)), [numbered, sections, items]);
  const handful = !numbered && fewRows(items);
  // A handful of pictured rows (a show's seasons): each is larger and says what it is about.
  const few = handful && !covers;
  // Rows with nothing to say but their name and their facts: as many columns as fit.
  const columns = !covers && !numbered && !few && !sections && items.length > 0 && items.every((row) => !aboutLine(row));
  const twoColumns = numbered && total <= TWO_COLUMN_ROWS && items.length === total;
  // Curated before alphabetical: a library's page opens with what came in last.
  const recentPath = recentPathOf(libraryPath);
  const recent = useShelfRows(recentPath ? browseListUrl(recentPath, { take: RECENT_COVERS }) : null);
  const recentRows = useMemo(
    () => (recentPath && !handful && !numbered ? (recent.items ?? []).filter((row) => row.id ?? row.itemId).slice(0, covers ? RECENT_COVERS : RECENT_ROWS) : []),
    [recentPath, recent.items, handful, numbered, covers],
  );
  // A listing of items (not an index of shelves) on a wide screen with a
  // pointer has a second column: a look at one row (BrowseLook.jsx). It is the
  // row the pointer or the keyboard is on, else the first row in view.
  const wide = useMediaQuery('(min-width: 1200px) and (hover: hover)', false, { getInitialValueInEffect: false }) === true;
  const isIndex = isSources || isLibraryIndex(items);
  const withLook = wide && !loading && !error && !hideSelfList && !isIndex && !twoColumns && !few && !covers && !columns && items.length > 0
    && !sections?.some((section) => coverFrameOf(section.items));
  const [lookedAt, setLookedAt] = useState(null);
  const lookedRow = withLook
    ? ((lookedAt?.place === place && [...recentRows, ...items].find((row) => String(row.id ?? row.itemId) === lookedAt.id)) || recentRows[0] || items[0])
    : null;
  const lookedId = lookedRow ? String(lookedRow.id ?? lookedRow.itemId) : null;
  const lookedIdRef = useRef(null);
  lookedIdRef.current = lookedId;
  const lookAt = (id) => { if (withLook && lookedIdRef.current !== String(id)) setLookedAt({ place, id: String(id) }); };
  useEffect(() => {
    if (!withLook) return undefined;
    const host = findScrollHost(rootRef.current);
    if (!host) return undefined;
    let frame = 0;
    const follow = () => {
      frame = 0;
      const box = host.getBoundingClientRect();
      const inView = (node) => { const r = node.getBoundingClientRect(); return r.top >= box.top && r.bottom <= box.bottom; };
      const rows = [...(rootRef.current?.querySelectorAll('[data-look-id]') ?? [])];
      const current = rows.find((node) => node.dataset.lookId === lookedIdRef.current);
      if (current && inView(current)) return;
      const first = rows.find(inView);
      if (first) setLookedAt({ place, id: first.dataset.lookId });
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(follow); };
    host.addEventListener('scroll', onScroll, { passive: true });
    return () => { host.removeEventListener('scroll', onScroll); if (frame) cancelAnimationFrame(frame); };
  }, [withLook, place, rootRef]);
  // The jump index: on a library's whole list and on a letter's page, when the library has letters.
  const indexed = letters.length > 1 && !isIndex && !numbered && (!handful || !!letterPage) && !loading && !error && items.length > 0;
  // The whole list names each letter where it starts; the index marks the one being read.
  const letterUnder = useMemo(() => (indexed && !letterPage ? letterOfRows(items, letters) : new Map()), [indexed, letterPage, items, letters]);
  // Until the letters are known their place is held, so the rows stay where they are.
  const lettersPending = !!letterIndexPath && !letterShelf.settled && letters.length === 0;
  // The rows say their own letters, so the headings among them wait for nothing and outlast an index that could not be read.
  const headed = indexed || (!!letterIndexPath && letters.length === 0 && (lettersPending || !!letterShelf.error) && !isIndex && !numbered && !handful);
  const startsAt = useMemo(() => {
    const starts = headed && !letterPage ? letterStarts(items, letters.length ? letters : USUAL_LETTERS) : new Map();
    // The letter of the first row read may have begun above it.
    if (unread > 0) starts.delete([...starts.keys()][0]);
    return starts;
  }, [headed, letterPage, items, letters, unread]);
  const letterIndex = (form) => (lettersPending && items.length > 0 ? <LettersShape form={form} /> : indexed
    // Resting on a letter reads its page ahead, so the jump paints at once.
    ? <ReadingLetters letters={letters} of={letterPage?.letter ?? null} under={letterUnder} rootRef={rootRef} form={form} onOpen={openLetter}
        onPrefetch={(letter) => prefetchBrowse(contentIdFromPath(letterPathOf(letterIndexPath, letter)), { modifiers })} />
    : null);
  // An item row's facts line: an episode's place and length, else its kind and length, with its watch state.
  const factsOf = (row, id) => (
    <RowSubtitle row={{ ...row, id }} base={episodeRows && String(row.type ?? row.metadata?.type) === 'episode'
      ? episodeSubtitle(row)
      : watchedSubtitle(sourceRootPresentation(episodeRows ? withoutLibrary(row) : inLibraryOf(row, headerItem)).subtitle, watchState(row))} />
  );
  const coverFacts = (row, id) => (
    <RowSubtitle row={{ ...row, id }} base={watchedSubtitle(coverLine(row, sourceRootPresentation(withoutLibrary(row)).subtitle, kindLabel(row)), watchState(row))} />
  );
  // A row of a long page that is far from the window (LongRows.jsx): its place and its name. Its key is the
  // full row's, so that it is one element, asleep or awake.
  const restingRow = (row, at) => {
    const id = String(row.id ?? row.itemId);
    return (
      <li key={id} data-testid={`browse-row-${id}`} data-row-at={at} data-look-id={id} className="browse-row result-row browse-row--item">
        <span className="result-row-main">
          <span className="art-frame" data-art-frame={covers ?? 'square'} />
          <span className="media-result-text"><span className="media-result-title">{sourceRootPresentation(row).title}</span></span>
        </span>
      </li>
    );
  };

  // A row that is on its way: its place alone, and its shape near the window.
  const unreadRow = (at, near) => (
    <li key={`unread ${at}`} data-row-at={at} aria-hidden="true" className="browse-row result-row browse-row--item">
      <span className="result-row-main">
        <span className="art-frame" data-art-frame={covers ?? 'square'} />
        <span className="media-result-text"><span className="media-result-title">{near ? <SkeletonText width="70%" /> : '\u00a0'}</span></span>
      </span>
    </li>
  );

  // In a numbered list the page says the kind and the maker once: a row keeps
  // its length, and beside it a note of what is particular to it (an artist who
  // is not the album's, how far it has been heard).
  const lengthOf = (row) => formatDuration(Number(row.duration ?? row.metadata?.duration));
  const noteOf = (row) => {
    const state = watchState(row);
    const heard = state?.kind === 'watched' ? 'Watched' : state?.line ?? null;
    return [row.artist && row.albumArtist && row.artist !== row.albumArtist ? row.artist : null, heard].filter(Boolean).join(' · ') || null;
  };

  // `tag`: a row inside another element is not a list item.
  // `lead`: the library that leads its kind: a larger name.
  const renderRow = (row, { tag: Tag = 'li', lead = false, at = 0, index, cover = false } = {}) => {
            const id = row.id ?? row.itemId;
            if (!id) return null;
            // An index row: what the shelf holds in place of its kind, a count
            // in place of the chevron. A library is a name, with no picture.
            const shelf = isShelfRow(row);
            const library = shelf && !sourceOf(row);
            const summary = shelf ? summaries[String(id)] ?? null : null;
            // A read that failed says nothing of how much there is.
            const held = shelf && !summary?.failed ? countLabel(row, summary) : null;
            const samples = shelf ? sampleLine(summary) : null;
            const count = held && <span className="browse-row-count" data-testid={`browse-row-count-${id}`}>{held}</span>;
            // Where the tap was, and the container page it was on, for the
            // play's context (media tech doc, "The item channel").
            const from = { entry: { point: 'browse' }, ...(isContainerView ? { launchedFrom: containerLaunch(containerId, headerItem) } : {}) };
            const rowIsContainer = row.itemType === 'container';
            // A source ("Movies & TV") is entered, not played: › opens it, Play lives in ⋮.
            const isSourceRow = rowIsContainer && /^[\w-]+:$/.test(String(id));
            // An item's row: its picture in the list's one frame, or its number.
            const number = !shelf && numbered ? Number(row.itemIndex ?? row.metadata?.itemIndex) : null;
            const about = shelf ? null : aboutLine(row);
            const watched = !shelf && watchState(row)?.kind === 'watched';
            return (
              <Tag key={id} data-testid={`browse-row-${id}`}
                className={`browse-row result-row${shelf ? ' browse-row--shelf' : ''}${library ? ' browse-row--library' : ''}${shelf && !library ? ' browse-row--source' : ''}${lead ? ' browse-row--lead' : ''}${shelf ? '' : ' browse-row--item'}${number ? ' browse-row--numbered' : ''}${watched ? ' browse-row--watched' : ''}${lookedId === String(id) ? ' browse-row--looked' : ''}`}
                data-look-id={shelf ? undefined : String(id)}
                data-row-at={index}
                {...(shelf ? {} : titleProps({ ...row, id }))}
                onPointerEnter={() => { if (rowIsContainer && !isSourceRow) prefetchBrowse(id, { modifiers }); if (!shelf) lookAt(id); }}
                onFocus={() => { if (rowIsContainer && !isSourceRow) prefetchBrowse(id, { modifiers }); if (!shelf) lookAt(id); }}>
                <ResultRow
                  item={{ ...row, id }}
                  title={sourceRootPresentation(row).title}
                  subtitle={(isSourceRow ? null : rowExtrasFor({ ...row, id }).playingOn?.onLine)
                    // A shelf: its count, then its first titles.
                    ?? (shelf && !summary ? <ShelfCountShape at={at} /> : null)
                    ?? (summary?.failed ? <><span className="browse-row-count" /><span className="browse-row-samples browse-row-unread">{cannotSee(refusalOf(summary), 'this shelf') ?? 'Couldn’t read this shelf'}</span></> : null)
                    ?? (shelf && (count || samples || lead) ? (
                      <>
                        {count}
                        {samples && (
                          // A library's line holds whole titles only (Browse.scss).
                          library ? (
                            <span className="browse-row-samples browse-row-samples--whole" title={samples}>
                              {summary.samples.map((name, at) => <span key={at}>{at ? `, ${name}` : name}</span>)}
                            </span>
                          ) : <span className="browse-row-samples">{samples}</span>
                        )}
                        {/* The first row's second line keeps its room. */}
                        {!samples && lead && <span className="browse-row-samples" />}
                      </>
                    ) : null)
                    // An item: its facts, then (on a wide page) what it is about.
                    ?? (shelf ? null : (
                      <>
                        {number ? (
                          <>
                            {lengthOf(row) && <span className="browse-row-facts">{lengthOf(row)}</span>}
                            {noteOf(row) && <span className="browse-row-note">{noteOf(row)}</span>}
                          </>
                        ) : <span className="browse-row-facts">{cover ? coverFacts(row, id) : factsOf(row, id)}</span>}
                        {about && !cover && <span className="browse-row-about">{about}</span>}
                      </>
                    ))}
                  art={<CoverArt item={{ ...row, id }} iconSize={22} onFailed={() => pictureFailed(String(id))} />}
                  leading={number ? <span className="browse-row-number">{number}</span> : shelf && !row.thumbnail ? sourceIconFor(row) : null}
                  testId={`browse-open-${id}`}
                  focusId={id}
                  onTap={() => rowIsContainer ? openContainer(row, id) : openDetail(id)}
                  onPlayAll={isSourceRow ? null : () => {
                    const route = rowIsContainer ? playContainerAsQueue(id, row, from) : dispatchLeafVerb('playNow', id, row, from);
                    if (route === 'ask') setOneShot({ kind: 'playOn', item: { ...row, id }, ...from });
                  }}
                  rowLabels={isSourceRow ? null : rowLabelsFor({ ...row, id }, from)}
                  extraActions={extraActions}
                  MoreMenu={ActionMenu}
                  onAction={action => {
                  if (runHousehold(action.kind, { ...row, id })) return;
                  if (action.kind === 'openScreen') { const deviceId = screenFor({ ...row, id }); if (deviceId) push('device', { deviceId }); return; }
                  if (action.kind === 'playHere') dispatchLeafVerb('playNow', id, row, { ...from, targetIds: [] });
                  else if (['playOn', 'addOn'].includes(action.kind)) setOneShot({ ...action, ...from });
                  else if (action.kind === 'details') openDetail(id);
                  else if (dispatchLeafVerb(action.kind, id, row, from) === 'ask') setOneShot({ kind: askKind(action.kind), item: { ...row, id }, ...from });
                  }}
                />
                {rowIsContainer && !shelf && <IconChevronRight size={18} aria-hidden className="browse-row-chevron" />}
              </Tag>
            );
  };

  const letterHead = (letter) => <li className="browse-letter" data-testid={`browse-letter-${letter}`}><h3 className="browse-letter__name">{letter}</h3></li>;

  // What the page is says how its rows will be drawn, before any is known.
  const kind = String(headerItem?.type ?? headerItem?.metadata?.type ?? '');
  const frame = ['movie', 'show', 'season'].includes(kind) ? 'tall' : null;
  const coversHere = shelf ? expectedFrame(shelfFacts?.shelf ?? shelfTile, openPanel) : (letterPage || letterIndexPath || kind === 'collection') && kind !== 'artist' ? 'tall' : null;
  const headerPending = !!pageId && !headerItem && !pageInfo && pageInfoLoading;
  const isLibrariesPage = segments.length === 1 && segments[0] === FEATURED_SOURCE;
  const listShape = {
    frame: kind === 'season' ? 'landscape' : frame, library: !!recentPath, indexed: !!letterIndexPath, wide,
    all: letterPage ? letterPage.letter : recentPath ? 'All' : null,
    covers: coversHere, columns: (!!shelf || !!letterIndexPath) && !coversHere,
    rows: kind === 'show' ? 'few' : kind === 'album' ? 'numbered' : null,
  };
  // The same component while the page says the same, so the shape is not drawn afresh.
  const ListHere = useMemo(() => () => <ListingShape {...listShape} />, Object.values(listShape)); // eslint-disable-line react-hooks/exhaustive-deps
  const RecentHere = useMemo(() => () => <RecentShape covers={covers} />, [covers]);

  // A source nobody has, or nothing by this id in one. An item that lists nothing is there, and says so itself.
  if (error?.status === 404 || (answered && items.length === 0 && pageInfoError?.status === 404)) return <NotFoundView />;

  return (
    <Stack role="region" aria-label="Browse results" {...regionProps} data-hold-shelf={holdShelf || undefined} data-testid="browse-view" className="browse-view" gap="md">
      {/* A page with its own title line (the root, a source) does not repeat its name in the trail. */}
      {(trail.length > 0 || !titled) && <nav className="browse-breadcrumb" aria-label="Breadcrumb">
        {trail.map((crumb, index) => (
          <React.Fragment key={`${crumb.shelf ?? crumb.path}-${index}`}>
            {index > 0 && <span className="browse-crumb-sep" aria-hidden="true">/</span>}
            <PlainButton
              className={titled ? 'home-link home-back' : 'browse-crumb'}
              data-testid={`browse-crumb-parent-${index}`}
              onPointerEnter={() => prefetchCrumb(crumb)}
              onFocus={() => prefetchCrumb(crumb)}
              onClick={() => openCrumb(crumb, index)}
            >
              {titled && index === 0 && <IconChevronLeft size={16} aria-hidden />}
              {crumb.label}
            </PlainButton>
          </React.Fragment>
        ))}
        {trail.length > 0 && !titled && <span className="browse-crumb-sep" aria-hidden="true">/</span>}
        {/* The current page is a link too: it goes to the top of this page. */}
        {!titled && <PlainButton
          className="browse-crumb browse-crumb--current"
          aria-current="page"
          data-testid="browse-crumb-current"
          onClick={() => { const host = findScrollHost(rootRef.current); if (host) host.scrollTop = 0; }}
        >
          {crumbLabel}
        </PlainButton>}
      </nav>}

      {titled && (
        <div className="browse-top">
        <div className="browse-page-head">
          <Title order={1} className="browse-page-title" data-testid="browse-page-title">{shelf && crumbLabel === '…' ? <SkeletonText width="6em" /> : crumbLabel}</Title>
          {isSources && !loading && !error && items.length > (featuredRow ? 1 : 0) && (
            <Text component="span" className="browse-page-count">{`${items.length - (featuredRow ? 1 : 0)} sources`}</Text>
          )}
          {!isSources && !loading && !error && total > 0 && panels.length < 2 && (
            <Text component="span" className="browse-page-count">{countLabel(shelf ? null : { id: `${segments[0]}:` }, { total, folders: items.every((row) => row.itemType === 'container') })}</Text>
          )}
        </div>
        {wholeItem && (shelf || (!loading && !error && items.length > 0)) && (
          <BrowseHeader item={wholeItem} contentId={wholeItem.id} titled={false} itemCount={total || null} onOpenParent={() => {}} />
        )}
        {shelf && !shelfFacts && (loading || error) && (!shelfTile || playIdOf(shelfTile)) && <BrowseHeaderShape titled={false} />}
        </div>
      )}

      {panels.length > 1 && (
        <Tabs unstyled value={openPanel} onChange={openShelfPanel} className="browse-panels">
          <TabRow tabs={panels.map(({ key, title, count }) => ({ id: key, name: title, count: Number.isFinite(count) ? count.toLocaleString('en-US') : null }))}
            open={openPanel} label={crumbLabel} testId="browse-panel" onReach={(key) => prefetchShelf(shelf, { panel: key })} />
        </Tabs>
      )}
      {shelf && !shelfFacts && (loading || error) && mayHavePanels(shelfTile) && <div className="browse-panels"><TabRowShape count={3} /></div>}

      {headerPending && <BrowseHeaderShape title={label ?? null} frame={recentPath || letterPage ? null : frame ?? 'square'} />}
      {isContainerView && (
        <BrowseHeader
          item={headerItem}
          contentId={containerId}
          itemCount={total || null}
          durationSeconds={durationSeconds}
          unwatched={unwatchedCount(items, total) ?? headerUnwatched?.unwatched ?? null}
          shownLinks={trail.map((crumb) => contentIdFromPath(crumb.path))}
          onOpenParent={openParent}
          onPrefetchParent={(parent) => prefetchBrowse(parent.contentId, { modifiers })}
          playRef={headerPlayRef}
          infoPending={!pageInfo && pageInfoLoading}
          summary={summaryText}
        />
      )}

      {!loading && !error && items.length === 0 && (
        <StateMessage state="empty" data-testid="browse-empty" className="browse-empty" title="Nothing here yet" />
      )}

      {incomplete && (
        <div className="browse-incomplete" role="status" data-testid="browse-incomplete">
          <span>Part of this shelf couldn’t be read</span>
          <Button density="compact" variant="secondary" onClick={retry}>Retry</Button>
        </div>
      )}

      {/* A refused shelf page keeps its Retry (its panels are withdrawn and asked again); any other list says why it is refused. */}
      {(loading || error) && (
        <ReadSlot error={shelf ? null : error} componentId="BrowsePage" regionId="content" name="this list" data-testid={listWait.outcome === 'loading' ? 'browse-view-loading' : 'browse-view-error'}
          placeholder={isLibrariesPage || isSources ? LibraryGroupsShape : ListHere}
          onAnimationStart={event => {
            if (shelf && event.animationName === 'ds-slot-appear' && event.target.parentElement === event.currentTarget) setAppeared(true);
          }}
          outcome={listWait.outcome} timing={timing} onRetry={retry} />
      )}
      {!loading && !error && !hideSelfList && (() => { let listing = (sections
        ? sections.map((section) => { const known = coverFrameOf(section.items); return (
          <section key={section.key} aria-label={section.label} data-testid={`browse-section-${section.key}`} className={known ? 'browse-covers' : undefined}>
            <Text component="h2" className="browse-section-title">{section.label} ({section.items.length})</Text>
            <CoverArtSet as="ul" className={known ? 'browse-list browse-list--covers' : 'browse-list browse-list--items browse-list--plain'} frame={known} items={section.items}>
              <TopMoreList items={section.items} n={SECTION_SHOWN} getId={(row) => row.id ?? row.itemId}
                keepIds={focusedId ? [focusedId] : []} moreAs="li" testId={`browse-section-${section.key}`}
                onExpand={(counts) => mediaLog.listMoreExpanded({ surface: `browse-section-${section.key}`, ...counts })}
                renderItem={(row) => renderRow(row, { cover: !!known })} />
            </CoverArtSet>
          </section>
        ); })
        : isSources ? (() => {
          const rest = items.filter((row) => row !== featuredRow);
          const isEmpty = (row) => isEmptyShelf(summaries[String(row.id ?? row.itemId)]);
          if (!rest.length) return items.length > 0 ? <StateMessage state="empty" data-testid="browse-empty" className="browse-empty" title="No other sources" /> : null;
          return (
            <SourceGroups groups={groupSources(rest.filter((row) => !isEmpty(row)))} empty={rest.filter(isEmpty)} renderRow={renderRow}
              firstRowsOf={(row) => wholeShelf(summaries[String(row.id ?? row.itemId)])}
              onOpenFirst={openFirstRow}
              titleOf={(row) => sourceRootPresentation(row).title}
              onOpen={(row) => openContainer(row, row.id ?? row.itemId)} />
          );
        })()
        : isLibraryIndex(items) ? (
          <div className="browse-index browse-index--libraries">
            <LibraryGroups groups={groupLibraries(items)} renderRow={renderRow} />
            {segments.length === 1 && segments[0] === FEATURED_SOURCE && <OtherSourcesFoot onOpen={openOtherSources} />}
          </div>
        )
        : covers || columns ? (
          <div className="browse-covers">
            <CoverArtSet as="ul" items={items} frame={covers} hold={place} className={`browse-list ${covers ? 'browse-list--covers' : 'browse-list--items browse-list--columns'}`}>
              <LongRows rows={items} place={place} openAt={focusedId} rootRef={rootRef} unread={unread} drawUnread={unreadRow}
                draw={(row, index) => renderRow(row, { index, cover: !!covers })} rest={restingRow}
                before={(row) => { const letter = startsAt.get(String(row.id ?? row.itemId)); return letter ? letterHead(letter) : null; }} />
            </CoverArtSet>
          </div>
        ) : (
          <CoverArtSet as="ul" items={numbered ? [] : items} hold={place}
            className={`browse-list browse-list--items${items.some((row) => aboutLine(row)) ? '' : ' browse-list--plain'}${few ? ' browse-list--few' : ''}${numbered ? ' browse-list--numbered' : ''}${twoColumns ? ' browse-list--down' : ''}`}
            // A short numbered list reads down its first column, then its second.
            style={twoColumns ? { '--browse-list-rows': Math.ceil(items.length / 2) } : undefined}>
            {unread > 0 && Array.from({ length: unread }, (_, at) => unreadRow(at, unread - at < 50))}
            {items.map((row) => {
              const letter = startsAt.get(String(row.id ?? row.itemId));
              if (!letter) return renderRow(row);
              return (
                <React.Fragment key={`letter-${letter}`}>
                  {letterHead(letter)}
                  {renderRow(row)}
                </React.Fragment>
              );
            })}
          </CoverArtSet>
        ));
        // A library: its latest arrivals lead, larger, then the whole of it under its count.
        if (recentPath && !handful && !numbered && !sections && !isIndex) {
          listing = (
            <>
              <SectionSlot resource={recent} name="Recently added" items={recentRows} placeholder={RecentHere} slotClass=""
                header={<Text component="h2" className="browse-section-title">Recently added</Text>}
                aria-label="Recently added" className="browse-recent">
                <section data-testid="browse-recent">
                <Text component="h2" className="browse-section-title">Recently added</Text>
                <div className="browse-covers">
                  <CoverArtSet as="ul" className={`browse-list ${covers ? 'browse-list--covers' : 'browse-list--items browse-list--columns'}`} frame={covers} items={recentRows}>
                    {recentRows.map((row) => renderRow(row, { cover: !!covers }))}
                  </CoverArtSet>
                </div>
                </section>
              </SectionSlot>
              <section className="browse-all" aria-label="All" data-testid="browse-all">
                <div className="browse-section-head">
                  <Text component="h2" className="browse-section-title">{`All (${Number(total).toLocaleString('en-US')})`}</Text>
                  {!wide && letterIndex('sheet')}
                </div>
                {listing}
              </section>
            </>
          );
        } else if ((indexed || lettersPending) && !sections) {
          // A letter's page (or a library with no latest arrivals): the list under its name and count.
          listing = (
            <section className="browse-all" aria-label={letterPage ? letterPage.letter : 'All'} data-testid="browse-all">
              <div className="browse-section-head">
                <Text component="h2" className="browse-section-title">{`${letterPage ? letterPage.letter : 'All'} (${Number(total).toLocaleString('en-US')})`}</Text>
                {!wide && letterIndex('sheet')}
              </div>
              {listing}
            </section>
          );
        }
        // A wide page with too few rows for a look (a letter with a handful of titles) still has the index beside them.
        if (!lookedRow) return (indexed || lettersPending) && wide ? <div className={`browse-listing browse-listing--indexed browse-listing--${covers || columns ? 'whole' : 'plain'}`}><div className="browse-listing__rows">{listing}</div>{letterIndex('column')}</div> : listing;
        const id = lookedRow.id ?? lookedRow.itemId;
        const container = lookedRow.itemType === 'container';
        return (
          <div className={`browse-listing${indexed || lettersPending ? ' browse-listing--indexed' : ''}`}>
            <div className="browse-listing__rows">{listing}</div>
            {letterIndex('column')}
            <BrowseLook row={lookedRow} title={sourceRootPresentation(lookedRow).title}
              facts={numbered ? [lengthOf(lookedRow), noteOf(lookedRow)].filter(Boolean).join(' · ') : factsOf(lookedRow, id)}
              place={numbered ? (lookedRow.terms?.ordinal ?? null) : null} shared={numbered} Icon={sourceIconComponent(lookedRow)} about={aboutLine(lookedRow)} container={container}
              onOpen={() => (container ? openContainer(lookedRow, id) : openDetail(id))} />
          </div>
        );
      })()}
      {refusalOf(appendError) && <div className="browse-incomplete" role="alert"><Refused refusal={refusalOf(appendError)} name="more titles" /></div>}
      {appendError && !refusalOf(appendError) && (
        <StateMessage state="error" role="alert" detail="More titles couldn't be loaded.">
          <Button ref={retryButtonRef} density="compact" variant="secondary"
            aria-disabled={loadingMore || undefined} aria-busy={loadingMore || undefined}
            onClick={() => { if (!loadingMore) loadMore(); }}>
            {loadingMore ? 'Retrying…' : 'Retry'}
          </Button>
        </StateMessage>
      )}
      {!loading && !error && !appendError && unread + rawItems.length < total && (
        <div ref={sentinelRef} data-testid="browse-page-sentinel" role="status" aria-label="Loading more titles" style={{ minHeight: 1 }}>
          {loadingMore ? 'Loading more…' : ''}
        </div>
      )}
      <ItemDestinationPicker action={oneShot} onClose={() => setOneShot(null)} />
    </Stack>
  );
}

export default BrowseView;
