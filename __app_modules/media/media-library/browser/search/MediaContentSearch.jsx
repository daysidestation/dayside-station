// frontend/src/modules/Media/search/MediaContentSearch.jsx
// The dock's content picker: the shared ContentCombobox wired as a TRANSIENT
// selector. It never persists a value (always value=""); selecting an item
// hands the id to useContentDispatch, which routes it to the full browse view,
// local playback, or a cast target based on the active view.
//
// Containers SELECT (selectContainers), they do not drill in the popover:
// picking "Tuttle Twins" opens the show on the canvas, where BrowseView has
// breadcrumbs, back, per-row Play Now, and survives a blur. In-popover
// drilling looked equivalent but threw the whole traversal away on close —
// on 2026-08-12 a user drilled show→season twice in 20s and still had to
// leave for Plex Web to find an episode id.
//
// Scope chips (ScopeChips.jsx, from SearchProvider's context) narrow the
// search sources via ContentCombobox's searchParams passthrough. They are the
// first row of the open list, never in the header at rest: there they read as
// page links (owner ruling 2026-12-29).
//
// Task 14 (spec D6): the same ONE tap grammar as SearchMode's mobile list.
// Row tap already routes through useContentDispatch's dispatch() (leaf ->
// play now, container -> ALWAYS browse — no change needed here for that
// part, it's the hook's job). What's new is the trailing verbs: ContentCombobox
// takes optional onPlayAll/onMore props (additive — every other caller of
// that shared, widely-used component leaves them unset and gets zero
// behavior change) that light up ResultRowActions on the container ▶ and
// leaf ⋯ respectively, wired to the exact same playContainerAsQueue /
// dispatch plumbing SearchMode uses (Details opens the info view from search).
import { classifyZoom } from '../../../../../__capabilities/device-dispatch/shared/zoomInvite.mjs';
import { nothingFound } from "./nothingFound.js";
import { ArtCollection } from "../shared/ArtCollection.jsx";
import { useTitleMenuOpen } from '../household/TitleMenu.jsx';
import { ArtFrame } from "../shared/ArtFrame.jsx";
import { usePastedInvite } from './link/usePastedInvite.jsx';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ContentCombobox } from "../../../../../__capabilities/content-catalog/browser/picker.mjs";
import { useSearchContext } from "./useSearchContext.js";
import { ScopeChips } from "./ScopeChips.jsx";
import { useRailEdge } from "./useRailEdge.js";
import { isReadKind } from '../habits/useReading.js';
import { askKind, useContentDispatch } from "./useContentDispatch.js";
import { containerLaunch } from "../lib/mediaPlayContext.js";
import { useDestinationInteraction } from "../cast/destinationInteraction.js";
import { useNav } from "../shell/NavProvider.jsx";
import { collapseResultEditions } from "./collapseResultEditions.js";
import { isContainer } from "../../../../../__capabilities/content-catalog/browser/combobox-state.mjs";
import { useRowLabels } from "./useRowLabels.js";
import getLogger from "../../../../../frontend/src/lib/logging/Logger.js";
import { SEARCH_RESULTS_SHOWN } from "./searchLimits.js";
import mediaLog from "../logging/mediaLog.js";
import { ItemDestinationPicker } from "../actions/ItemDestinationPicker.jsx";
import { useHouseholdResultActions } from "../household/useHouseholdResultActions.js";
import { usePlayDestination } from "../habits/usePlayDestination.js";
import { rankByHabits } from "../habits/mediaHabits.js";
import { itemsForPick, usePickFor } from "./pickFor.js";
import { LeftOutNote, PickForChip } from "./PickForChip.jsx";
import { PlayChoice } from "./PlayChoice.jsx";
import { useReturnFromSearchDetail } from "./useReturnFromSearchDetail.js";
import { useSearchRecents } from "./useSearchRecents.js";
import { useLinkResult, isLinkItem } from "./link/useLinkResult.js";
import { orderByIntent, withSections } from "./intentOrder.js";
import { crossScopeGroups, crossScopeHeading } from "./crossScope.js";
import { LoadErrorLine } from "../shared/LoadErrorLine.jsx";
import "./Search.scss";

const renderSearchFailure = (failure) => <LoadErrorLine kind="search" {...failure} />;

// Where ▶ plays is not part of the box: the dock shows it beside the box
// (search/DestinationControl.jsx). Tab moves focus as anywhere else; Alt+↓ in
// the box opens the dock's destination list.
export function MediaContentSearch({ inputRef: suppliedInputRef }) {
  const ownInputRef = useRef(null);
  const inputRef = suppliedInputRef ?? ownInputRef;
  const railEdge = useRailEdge();
  // How the last pick was made, for the log: Enter in the box, else a tap.
  const viaRef = useRef('tap');
  const [oneShotAction, setOneShotAction] = useState(null);
  const { scopes, currentScopeKey, currentScope, setScopeKey, resetScope, noteSearchWords } = useSearchContext();
  const { dispatch, dispatchLeafVerb, playContainerAsQueue } = useContentDispatch();
  const { rowLabelsFor, continueFor, screenFor } = useRowLabels();
  // Opened for one device: one pick, there (pickFor.js).
  const pick = usePickFor();
  // What the open list closes for: a pick just sent, or a page opened from a row (the pick then goes on).
  const closingRef = useRef(null);
  const picked = useCallback((route) => {
    if (!pick || (route !== 'cast' && route !== 'local')) return undefined;
    closingRef.current = { sent: pick };
    return 'close';
  }, [pick]);
  // Sent from the dialog a row opened: the list behind it closes as it does for the row's own ▶.
  const closeListRef = useRef(null);
  const dialogDone = useCallback((sent) => {
    setOneShotAction(null);
    if (sent?.targetIds && picked('cast') === 'close') closeListRef.current?.();
  }, [picked]);
  const { extraActions, runHousehold } = useHouseholdResultActions();
  const { push } = useNav();
  const titleMenuOpen = useTitleMenuOpen();
  const { scoresFor, rememberedFor, recordPick } = usePlayDestination();
  const lastRankedRef = useRef(null);
  const log = useMemo(() => getLogger().child({ component: 'media-content-search' }), []);
  // The words the list on screen was ranked for: a pick is remembered
  // against them (a row opened or played is what those words meant).
  const queryRef = useRef('');
  const shownRef = useRef([]);
  // Where the tap was, for the play's context (media tech doc, "The item
  // channel"): the row's place in the results shown, when it is one of them.
  const searchFrom = useCallback((id) => {
    const position = shownRef.current.findIndex((row) => row?.id === id);
    return { entry: { point: 'search', position: position >= 0 ? position : null } };
  }, []);
  // The empty box offers Continue and recent searches (owner ruling
  // 2026-11-27). Words are remembered, with their scope, only once the person
  // acts on their results (opens or plays a row), never per keystroke.
  const recents = useSearchRecents({ allScopeKey: scopes[0]?.key ?? null });
  const currentScopeRef = useRef(currentScope);
  currentScopeRef.current = currentScope;
  const rememberWords = useCallback(() => {
    const words = queryRef.current;
    if (words && words.trim().length >= 2) recents.remember(words.trim(), currentScopeRef.current);
  }, [recents]);
  const idle = useMemo(() => ({
    items: itemsForPick(recents.continueItems, pick),
    itemsTitle: 'Continue',
    searches: recents.searches,
    onPickItem: (item, via) => log.info('search.recent-picked', { kind: 'continue', contentId: item?.id ?? null, via }),
    onPickSearch: (entry, via) => {
      log.info('search.recent-picked', { kind: 'search', scopeKey: entry.scopeKey ?? null, via });
      const known = scopes.some((sc) => sc.key === entry.scopeKey || (sc.children || []).some((c) => c.key === entry.scopeKey));
      if (entry.scopeKey && known) setScopeKey?.(entry.scopeKey);
      else resetScope?.();
    },
    onForgetSearch: (entry) => recents.forget(entry.text),
    onClearSearches: () => recents.clear(),
    onShown: (counts) => log.info('search.recents-shown', counts),
  }), [recents, scopes, setScopeKey, resetScope, log, pick]);
  // A remembered pick holds row 1 from the first keystroke (drawn from what
  // was kept of it) in the catalog-wide scope only — a narrowed scope shows
  // only what the search returns for it.
  const wholeCatalog = currentScopeKey == null || currentScopeKey === scopes[0]?.key;
  // A scope that finds nothing or very little looks everywhere else in the
  // background (2026-12-02); its matches are named by the scope they belong
  // to, under "Not in Music — found in Movies".
  const describeCrossScope = useCallback(
    (items) => crossScopeGroups(items, scopes, { exclude: [currentScopeKey] }),
    [scopes, currentScopeKey],
  );
  // The words in the box: emptying it returns the scope to All (SearchProvider).
  const onSearchTextChange = useCallback((text) => { noteSearchWords?.(text); }, [noteSearchWords]);
  // A pasted YouTube link or video id (link/useLinkResult.js): the box's words as
  // typed or pasted, and one result for that video above the rest.
  const [boxText, setBoxText] = useState('');
  const invite = usePastedInvite(() => setBoxText(''));
  const link = useLinkResult(boxText);
  const linkItem = link.item;
  const transformResults = useCallback((results, { query = '', searching = false, crossScope = false, top = null } = {}) => {
    // The matches found outside the scope: editions once, picks for these
    // words first; the list on screen (its words, positions, link card) is
    // not theirs to change.
    if (crossScope) return rankByHabits(itemsForPick(collapseResultEditions(results), pick), scoresFor(query), null);
    queryRef.current = query;
    // Shown as soon as they are found; the leading rows go above them when they come.
    const collapsed = itemsForPick(collapseResultEditions(orderByIntent(results, top)), pick);
    const scores = scoresFor(query);
    const ranked = // A placeholder only while sources are still answering: a search that
    // settles without the item (gone from the library) shows what it found.
    rankByHabits(collapsed, scores, wholeCatalog && searching ? rememberedFor(query) : null);
    if (ranked !== collapsed && lastRankedRef.current !== query) {
      lastRankedRef.current = query;
      mediaLog.habitResultsRanked({ textLength: query.trim().length, boosted: scores.size });
    }
    const sectioned = withSections(ranked, top, (id) => scores.has(id));
    // The link's card only for the words it was found for (never a stale one).
    return linkItem && query.trim() === boxText.trim() ? [linkItem, ...sectioned] : sectioned;
  }, [scoresFor, rememberedFor, wholeCatalog, linkItem, boxText, pick]);
  // The header's destination control is in use: keep this search open (FIND.1b).
  const { active: destinationInteractionActive, openList: openDestinationList } = useDestinationInteraction();

  // Transient: ContentCombobox reverts to value="" on close, so a selection is
  // a one-shot dispatch, never a committed/persisted value.
  const handleChange = useCallback((id, item) => {
    if (!id) return; // clear/empty commits are no-ops for a transient picker
    // The link's card has nothing to open: its ▶ and ⋯ are what play it.
    if (isLinkItem(item)) return undefined;
    log.info('select', { contentId: id, title: item?.title ?? null, type: item?.type ?? null });
    recordPick(queryRef.current, { ...item, id }, 'open');
    rememberWords();
    // `route` is 'peek' | 'cast' | 'browse' | 'local' — without it, a selection that went
    // to the wrong surface is invisible in the logs. It records the routing
    // INTENT, not the outcome: the cast dispatch is async and unawaited, so a
    // dispatch that later fails (or is swallowed by the dedupe window) still
    // logs route:'cast'. Outcome lives in dispatch.succeeded/failed/deduplicated.
    // From search: the info view opens with its PLAY focused (a second Enter
    // plays, by that button's own activation), and Back comes back here.
    const route = dispatch(id, item, { from: 'search', via: viaRef.current });
    viaRef.current = 'tap';
    log.info('dispatch', { contentId: id, route });
    return route;
  }, [dispatch, log, recordPick, rememberWords]);

  // Back from an info view this search opened: the box takes focus again,
  // which reopens the kept list on the row that was picked. Only while the
  // box is on screen (on a phone the full-screen search reopens instead —
  // MediaAppShell).
  useReturnFromSearchDetail(useCallback(({ contentId }) => {
    const el = inputRef.current;
    if (!el?.isConnected || !el.getClientRects().length) return;
    el.focus({ preventScroll: true });
    mediaLog.searchReturned({ contentId, surface: 'dock' });
  }, [inputRef]));

  // Trailing ▶ on a container row: send the whole thing to the current
  // destination. Its outcome is reported by useContentDispatch through the
  // one outcome system, the same as every other entry point.
  // `targetIds`: one play somewhere else, picked from the row ▶'s list.
  const handlePlayAll = useCallback((item, targetIds = null) => {
    const id = item?.id;
    if (!id) return;
    if (isLinkItem(item)) { link.playPrimary(); return; }
    log.info('select', { contentId: id, title: item?.title ?? null, type: item?.type ?? null, verb: 'playAll' });
    recordPick(queryRef.current, item, 'play');
    rememberWords();
    // A playable row's own ▶: play it where the ▶ says.
    // A film nobody has chosen a screen for asks where (its ▶ read "Play on…").
    const from = { ...searchFrom(id), ...(Array.isArray(targetIds) ? { targetIds } : {}) };
    const ask = (route, what = item) => { if (route === 'ask') setOneShotAction({ kind: 'playOn', item: what, ...from }); };
    if (!isContainer(item)) {
      const route = dispatchLeafVerb('playNow', id, item, from);
      ask(route);
      log.info('dispatch', { contentId: id, route, verb: 'play' });
      return picked(route);
    }
    // FIND.8b/AC2: with a part under way the inline play IS "Continue S2E7".
    const cont = continueFor(item);
    if (cont) {
      mediaLog.collectionContinued({ collectionId: id, contentId: cont.contentId, label: cont.label });
      const episode = { id: cont.contentId, title: cont.title, type: 'episode', itemType: 'leaf' };
      const route = dispatchLeafVerb('playNow', cont.contentId, episode, { ...from, launchedFrom: containerLaunch(id, item) });
      ask(route, episode);
      log.info('dispatch', { contentId: cont.contentId, route, verb: 'continue' });
      return picked(route);
    }
    const route = playContainerAsQueue(id, item, from);
    ask(route);
    log.info('dispatch', { contentId: id, route, verb: 'playAll' });
    return picked(route);
  }, [picked, playContainerAsQueue, dispatchLeafVerb, continueFor, log, recordPick, rememberWords, link, searchFrom]);

  // A row's ▶ is an icon named for where it plays; a right-click or long
  // press on it opens the destination list for that one play.
  const rowLabels = useCallback((item) => {
    if (isLinkItem(item)) return link.rowLabels;
    const labels = rowLabelsFor(item);
    if (!labels || !labels.playChoice) return labels;
    return {
      ...labels,
      wrapPlay: (button) => (
        <PlayChoice item={item} asks={!!labels.playAsks} enabled={!labels.playBusy}
          onPlayOn={(targetIds) => handlePlayAll(item, targetIds)}
          onChooseSeveral={() => setOneShotAction({ kind: 'playOn', item, ...searchFrom(item.id) })}>
          {button}
        </PlayChoice>
      ),
    };
  }, [link.rowLabels, rowLabelsFor, handlePlayAll, searchFrom]);

  // Trailing ⋯ on a leaf row: Play Now / Play Next / Up Next / Add to Queue
  // / Open detail.
  const handleMore = useCallback((action, item) => {
    const id = item?.id;
    if (!id) return;
    if (isLinkItem(item)) { link.onAction(action); return; }
    log.info('row_action', { contentId: id, action });
    if (isReadKind(action) || ['playNow', 'playHere', 'playOn', 'detail', 'details'].includes(action)) { recordPick(queryRef.current, item, action); rememberWords(); }
    if (runHousehold(action, item)) return;
    if (action === 'openScreen') {
      const deviceId = screenFor(item);
      if (!deviceId) return;
      push('device', { deviceId });
      return 'close';
    }
    const from = searchFrom(id);
    if (action === 'playHere') return picked(dispatchLeafVerb('playNow', id, item, { ...from, targetIds: [] }));
    if (action === 'playOn' || action === 'addOn') { setOneShotAction({ kind: action, item, ...from }); return; }
    if (action !== 'detail' && action !== 'details') {
      const route = dispatchLeafVerb(action === 'upNext' ? 'playFirst' : action, id, item, from);
      if (route === 'ask') setOneShotAction({ kind: askKind(action), item, ...from });
      if (route === 'read') { closingRef.current = { opened: true }; return 'close'; }
      return picked(route);
    }
    // Details is a look, like selecting the row: the list closes (the words
    // stay) and the info view opens; Back comes back to these results.
    push('item', { contentId: id, from: 'search' });
    closingRef.current = { opened: true };
    return 'close';
  }, [push, log, dispatchLeafVerb, picked, runHousehold, recordPick, screenFor, rememberWords, link, searchFrom]);

  // The list closed. A pick made, or given up with Escape, goes back to the button that opened the search.
  const handleClose = useCallback((reason) => {
    const closing = closingRef.current;
    closingRef.current = null;
    const made = closing?.sent ?? pick;
    if (!made || closing?.opened) return;
    mediaLog.pickForClosed({ deviceId: made.deviceId, reason: closing?.sent ? 'picked' : reason });
    made.clear();
    if (reason === 'escape') made.returnFocusRef?.current?.focus({ preventScroll: true });
  }, [pick]);

  return (
    <div data-testid="media-search-bar" className="media-search-bar">
      <ItemDestinationPicker action={oneShotAction} onClose={dialogDone} />
      <div
        className="media-search-input-wrap"
        {...invite.handlers}
        onKeyDownCapture={(e) => {
          // Alt+↓ in the box opens the destination list (before the
          // combobox reads ↓ as a move through the results).
          if (e.key === 'ArrowDown' && e.altKey && e.target?.tagName === 'INPUT') {
            e.preventDefault();
            e.stopPropagation();
            if (!pick) openDestinationList?.();
            return;
          }
          viaRef.current = e.key === 'Enter' ? 'enter' : 'tap';
        }}
        onPointerDownCapture={() => { viaRef.current = 'tap'; }}
        // The words for the link lookup are read in the BUBBLE phase, after
        // the box's own onChange. Never onInputCapture: a state change there
        // flushes (a microtask between capture and bubble on a real
        // keystroke) and re-renders the controlled box with its old value
        // before its onChange runs, so React sees no change and the key is
        // lost — "silly" typed left "l" in the box (2026-11-28).
        onInput={(e) => { if (e.target?.tagName === 'INPUT' && classifyZoom(e.target.value).kind === 'other') setBoxText(e.target.value ?? ''); }}
      >
        {invite.result || <ContentCombobox
          inputRef={inputRef}
          value=""
          onChange={handleChange}
          onPlayAll={handlePlayAll}
          onMore={handleMore}
          onAction={({ kind, item }) => handleMore(kind, item)}
          transformResults={transformResults}
          shownRowsRef={shownRef}
          // Smart long lists: the first eight (habit-ranked), then Show all N.
          collapseAt={SEARCH_RESULTS_SHOWN}
          onShowAll={(counts) => mediaLog.listMoreExpanded({ surface: 'search', ...counts })}
          resultExtraActions={extraActions}
          resultRowLabels={rowLabels}
          renderArt={(item, Icon) => <ArtFrame item={item.thumbnail || !item.imageUrl ? item : { ...item, thumbnail: item.imageUrl }} icon={Icon} iconSize={16}
            menu={isLinkItem(item) ? false : { onVerb: (kind) => { if (handleMore(kind, item) === 'close') closeListRef.current?.(); } }} />}
          // Always square: a source that answers later must not resize the rows on screen.
          renderArtSet={(items, rows) => <ArtCollection frame="square" items={items} className="media-search-art">{rows}</ArtCollection>}
          // The box names the scope it searches while one other than All is on.
          placeholder={pick ? 'Search' : wholeCatalog || !currentScope?.label ? 'Search the library…' : `Search ${currentScope.label}…`}
          boxLead={pick && <PickForChip pick={pick} onRemove={() => { pick.clear(); inputRef.current?.focus(); }} />}
          boxLeadWidth={pick ? `min(${pick.said.length + 9}ch + 3.5rem, 60%)` : undefined}
          listFooter={pick && <LeftOutNote pick={pick} />}
          onClose={handleClose}
          closeRef={closeListRef}
          selectContainers
          renderFailure={renderSearchFailure}
          searchParams={currentScope?.params ?? ''}
          // D5: scopes[0] is the catalog-wide ("All") scope by convention
          // (SearchProvider seeds currentScopeKey from it and resetScope()
          // returns to it). A scope chip is the person's choice, so an empty
          // scoped search is offered the wider search ("Search everything")
          // rather than widened for them (2026-11-27). scopeKey/scopeLabel
          // are for observability and for naming the scope.
          fallbackSearchParams={scopes[0]?.params ?? ''}
          widenOnEmpty="offer"
          crossScopeOnEmpty
          describeCrossScope={describeCrossScope}
          crossScopeTitle={crossScopeHeading}
          onSearchTextChange={onSearchTextChange}
          idle={idle}
          scopeKey={currentScopeKey}
          scopeLabel={currentScope?.label ?? null}
          emptyMessage={(words) => nothingFound(words, { pick })}
          logApp="media"
          dropdownClassName={`media-search-dropdown${pick ? ' media-search-dropdown--for-one' : ''}`}
          dropdownLeft={railEdge}
          // The filters belong to the search: they show with it, above what it finds.
          dropdownHeader={<ScopeChips />}
          boxTag={wholeCatalog ? null : currentScope?.label ?? null}
          appResults
          allowFreeform={false}
          retainQueryOnEscape
          // The box keeps its words and results when the list closes for any
          // reason (clicking away, opening a result): going back to the same
          // search is the common case. ✕ clears it.
          retainQueryOnClose
          // No retainPlayableSelection: picking a playable row OPENS it (its
          // detail page), so the list closes like any navigation does.
          // No scope reset on close: the kept query keeps its scope too, so the
          // results shown on reopen are the ones it found.
          // A one-shot Play on… / Add on… picker is a destination choice made FOR this search: its
          // modal takes focus, which must not read as leaving the search (FIND.1a/AC5).
          destinationInteractionActive={destinationInteractionActive || oneShotAction !== null || titleMenuOpen}
        />}
      </div>
    </div>
  );
}

export default MediaContentSearch;
