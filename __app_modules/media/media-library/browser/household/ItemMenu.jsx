import { usePlaybackQuality } from "../quality/PlaybackQualityProvider.jsx";
import { supportsQualityOverrides } from "../quality/PlaybackQualityButtons.jsx";
// frontend/src/modules/Media/household/ItemMenu.jsx
// One ⋯ menu with the whole verb set, used by every start-page tile, by
// Played earlier rows and Now-on cards. Which household verbs appear depends
// on where the item is shown: Remove from the household list only where the
// list shows it (recent, carry on, suggestions — FIND.13a), watched marks on
// playable items (FIND.10a/AC6), favourite on anything (FIND.12a).
//
// Two containers, one list (2026-12-26). With room beside the row it is a
// dropdown at the ⋯. On a phone it is a bottom sheet (the shared Sheet) named
// for the item: a dropdown there lay over the row it belonged to and cut the
// titles and the Play beside it. Either way the four verbs come first, each a
// mark and its words, and the rest wait behind More (k). Opened, the rest are
// not one more run of equal rows: they stand in groups by what they are for
// (Play, Queue, This item, Household), each under its small label: in
// the sheet as rows like the first four, in the dropdown as plain words two
// to a line (each form is the one the judge scored better there).
import React, { useContext, useRef, useState } from 'react';
import { ActionIcon, Menu } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { ActionMenu } from '@/lib/ui/ActionMenu.jsx';
import { ContextMenu } from '@/lib/ui/ContextMenu.jsx';
import { Sheet } from '@/lib/ui/Sheet.jsx';
import {
  IconAdjustments, IconArrowsShuffle, IconCarouselHorizontal, IconAppWindow, IconCast, IconChevronDown, IconDeviceMobile, IconDeviceRemote, IconDeviceLaptop, IconDotsVertical,
  IconEye, IconEyeOff, IconHeart, IconHeartFilled, IconInfoCircle, IconNotebook, IconPlayerPlay, IconPlayerTrackNext, IconPlaylist,
  IconPlaylistAdd, IconPlaylistX, IconRowInsertTop,
} from '@tabler/icons-react';
import { Button } from '@/lib/ui/Button.jsx';
import { PlainButton } from "../shared/PlainButton.jsx";
import { isCollection } from "./useItemVerbs.jsx";
import { isShowItem } from "../search/showOn.js";
import { readingOf } from "../lib/reading.js";
import { usePressHoldOffer } from "../../../../../frontend/src/lib/ui/usePressHoldOffer.js";
import mediaLog from "../logging/mediaLog.js";
import { ITEM_VERBS, itemLabels, verbsOf } from "../shared/itemVerbs.js";
import { usePlayDestination } from "../habits/usePlayDestination.js";
import { useReadWhere } from '../habits/useReadWhere.js';
import { stillPlays } from '../cast/castCopy.js';
import { FleetContext } from '../fleet/FleetProvider.jsx';
import { entryIn, statusIn } from '../fleet/fleetStatus.js';
import { titleProps } from './titleAt.js';
import { itemMenuEntries, menuItemKind, MENU_LABELS, splitItemMenu } from "../actions/itemMenuTable.js";
import { holdsGames, isGame } from "../cast/gameTargets.js";
import { offersShuffle } from "../../../../../__capabilities/content-catalog/browser/kind-labels.mjs";
import { TopMoreMenu } from '@/lib/ui/TopMore.jsx';
import { usePhoneKeeps } from "../cast/usePhoneKeeps.jsx";
import { useOpenWindow } from '../cast/useOpenWindow.js';
import { usePutOnDisplay } from '../browse/PutOnDisplay.jsx';
import "./ItemMenu.scss";

// The mark beside each verb. A Keep on Phone entry carries its target in the kind.
const ENTRY_ICON = {
  read: IconNotebook, readHere: IconNotebook,
  continue: IconPlayerPlay, playNow: IconPlayerPlay, playHere: IconDeviceLaptop, openScreen: IconDeviceRemote, shuffle: IconArrowsShuffle,
  playNext: IconPlayerTrackNext, playFirst: IconRowInsertTop, playNextFront: IconRowInsertTop, add: IconPlaylistAdd, playOn: IconCast, addOn: IconPlaylist, openWindow: IconAppWindow,
  quality: IconAdjustments, details: IconInfoCircle, favourite: IconHeart, unfavourite: IconHeartFilled, putOnDisplay: IconCarouselHorizontal,
  watched: IconEye, unwatched: IconEyeOff, hide: IconPlaylistX,
};
/** What is known of the first of these devices that does not report, in a word or two; null when all do. */
function useReportNote(devices) {
  const fleet = useContext(FleetContext);
  for (const device of devices) {
    const status = statusIn(fleet, device, entryIn(fleet?.entries, fleet?.store?.getAll?.(), device));
    if (stillPlays(status)) return status.doing;
  }
  return null;
}
const EntryWords = ({ entry }) => <span>{entry.label}{entry.note && <span className="item-menu__note">{entry.note}</span>}</span>;
function EntryIcon({ kind }) {
  const Icon = ENTRY_ICON[kind] ?? (keepTestKind(kind) ? IconDeviceMobile : null);
  return Icon ? <Icon size={18} aria-hidden /> : <span className="item-menu__no-icon" aria-hidden />;
}

// PLAY.5a/AC3: Play next, and — on press and hold — "At the very front".
function PlayNextItems({ testId, fire, label }) {
  const { offered, bind, guardClick } = usePressHoldOffer({ onOffered: () => mediaLog.playNextHoldOffered({ surface: 'item-menu' }) });
  return (
    <>
      <Menu.Item data-testid={`${testId}-verb-playNext`} leftSection={<EntryIcon kind="playNext" />} closeMenuOnClick={!offered} {...bind} onClick={guardClick(fire('playNext'))}>{label}</Menu.Item>
      {offered && (
        <Menu.Item data-testid={`${testId}-verb-playNextFront`} leftSection={<EntryIcon kind="playNextFront" />} onClick={(event) => { mediaLog.playNextFrontChosen({ surface: 'item-menu' }); fire('playFirst')(event); }}>{MENU_LABELS.playNextFront}</Menu.Item>
      )}
    </>
  );
}

// What the entries behind More are for; the first is named by the item's own verb. A kind not named here is about the item.
// In the dropdown, words too long for half a line take the whole of it.
const wideWord = (label) => String(label ?? '').length > 20;
const MORE_GROUPS = [
  { key: 'play', label: null, kinds: ['continue', 'playNow', 'playHere', 'openScreen', 'shuffle', 'playOn', 'openWindow'] },
  { key: 'queue', label: 'Queue', kinds: ['playNext', 'playFirst', 'add', 'addOn'] },
  { key: 'item', label: 'This item', kinds: null },
  { key: 'household', label: 'Household', kinds: ['favourite', 'unfavourite', 'putOnDisplay', 'watched', 'unwatched', 'hide'] },
];

/**
 * The entries behind More as labelled groups, in the groups' order and, within
 * one, the table's. Dividers are dropped: the labels part the groups.
 * @returns {Array<{ key: string, label: string, entries: object[] }>}
 */
export function groupMoreEntries(entries = [], verb = ITEM_VERBS.unknown.verb) {
  const named = new Map(MORE_GROUPS.flatMap((group) => (group.kinds ?? []).map((kind) => [kind, group.key])));
  return MORE_GROUPS
    .map((group) => ({ key: group.key, label: group.label ?? verb, entries: entries.filter((entry) => !entry.divider && (named.get(entry.kind) ?? 'item') === group.key) }))
    .filter((group) => group.entries.length > 0);
}


// Test ids predate the table: a favourite toggle keeps one id either way.
const TEST_ID_KIND = { unfavourite: 'favourite' };

/**
 * @param {object} props
 * @param {object} props.item         { id, title, type, itemType, thumbnail }
 * @param {(kind: string) => void} props.onVerb
 * @param {boolean} [props.favourite] is it a favourite now
 * @param {boolean|null} [props.watched] true/false when known, null when not
 * @param {boolean} [props.removable] shown in a household list
 * @param {string} props.testId       prefix for the menu's test ids
 * @param {{id: string, title?: string}[]|null} [props.editions] other editions of this
 *   item that a collapsed tile stands for (the tile's own first, then the rest)
 * @param {(edition: object) => void} [props.onEdition] open one edition
 * @param {string|null} [props.continueLabel] "Continue <part>" entry, when there is a next part
 * @param {{ name: string }|null} [props.playingOn] the screen it is on right now:
 *   offers "Open <screen>" (onVerb('openScreen'), addendum item 5)
 * @param {{x: number, y: number}|null} [props.at] open at this place of the window, with no ⋯ (TitleMenu.jsx);
 *   `onClose` ends it, and the focus goes back to `returnFocusRef`
 */
/** Keep on Phone entries carry their target in the kind; the test id names only the verb. */
function keepTestKind(kind) {
  const m = /^(keepOn|unkeepOn|cancelKeepOn):/.exec(kind ?? '');
  return m ? { keepOn: 'keep-on', unkeepOn: 'unkeep-on', cancelKeepOn: 'cancel-keep-on' }[m[1]] : null;
}

// The same in the phone's sheet: a row, and under it the hold's offer.
function PlayNextRows({ testId, fire, label, close }) {
  const { offered, bind, guardClick } = usePressHoldOffer({ onOffered: () => mediaLog.playNextHoldOffered({ surface: 'item-menu' }) });
  return (
    <>
      <li role="none">
        <PlainButton role="menuitem" className="item-menu__row" data-testid={`${testId}-verb-playNext`} {...bind}
          onClick={guardClick((event) => { if (!offered) close(); fire('playNext')(event); })}>
          <EntryIcon kind="playNext" /><span>{label}</span>
        </PlainButton>
      </li>
      {offered && (
        <li role="none">
          <PlainButton role="menuitem" className="item-menu__row" data-testid={`${testId}-verb-playNextFront`}
            onClick={(event) => { mediaLog.playNextFrontChosen({ surface: 'item-menu' }); close(); fire('playFirst')(event); }}>
            <EntryIcon kind="playNextFront" /><span>{MENU_LABELS.playNextFront}</span>
          </PlainButton>
        </li>
      )}
    </>
  );
}

export function ItemMenu({
  item, onVerb, favourite = false, watched = null, removable = false, testId,
  editions = null, onEdition = null, continueLabel = null, playingOn = null,
  at = null, onClose = null, returnFocusRef = null,
}) {
  const quality = usePlaybackQuality();
  const triggerRef = useRef(null);
  const collection = isCollection(item);
  const phoneKeeps = usePhoneKeeps();
  const putOnDisplay = usePutOnDisplay();
  const { offered: windows } = useOpenWindow();
  // A phone has no room beside the row: the menu is a sheet from the bottom.
  const phone = useMediaQuery('(max-width: 767px)', false, { getInitialValueInEffect: false });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMore, setSheetMore] = useState(false);
  const closeSheet = () => { setSheetOpen(false); setSheetMore(false); onClose?.(); };
  const [grown, setGrown] = useState(0);
  // The menu's plays and queue verbs go where the tile's ▶ goes; say so.
  const { destinationFor } = usePlayDestination();
  const destination = destinationFor(item);
  const elsewhere = destination.targetIds.length > 0;
  const named = itemLabels(item, destination);
  const reading = readingOf(item);
  const read = useReadWhere();
  const note = useReportNote(reading ? read.devices : destination.devices);
  const surface = at ? 'title' : 'tile';
  // Opened at a title, it closes before what was picked runs: what that opens takes the focus last.
  const fire = (kind) => (event) => { event?.stopPropagation?.(); if (at && !phone) onClose?.(); onVerb(kind); };
  const openQuality = event => {
    event.stopPropagation();
    if (at && !phone) onClose?.();
    triggerRef.current?.focus({ preventScroll: true });
    quality.openForItem(item);
  };
  // Addendum item 7: the entries and their words come from the one table.
  // Smart long lists: Play / Continue, Play on…, Play Next, Add to Queue,
  // then the rest behind this menu's More.
  const entries = splitItemMenu(itemMenuEntries({
    surface,
    kind: menuItemKind({ collection, show: isShowItem(item), reading, game: isGame(item), games: holdsGames(item) }),
    shuffle: offersShuffle(item),
    verbs: verbsOf(item),
    where: { elsewhere, short: named.short, sentence: named.sentence, ask: destination.source === 'ask', note, read },
    playingOn, continueLabel, favourite, watched, removable,
    quality: !!quality && supportsQualityOverrides(item),
    keep: phoneKeeps.forItem(item).entries,
    displayable: putOnDisplay.offers(item),
    windows,
  }), surface);
  const topEntries = entries.filter((entry) => !entry.more);
  const moreEntries = entries.filter((entry) => entry.more)
    .map((entry, index) => (entry.divider ? { ...entry, key: `more-divider-${index}` } : entry));
  const hasEditions = Array.isArray(editions) && editions.length > 1 && onEdition;
  const hiddenCount = moreEntries.filter((entry) => !entry.divider).length;
  // The editions a tile stands for are a group of their own, after the item's.
  const moreGroups = groupMoreEntries(moreEntries, verbsOf(item).verb).flatMap((group) => (group.key === 'item' && hasEditions && group.entries.some((entry) => entry.kind === 'details')
    ? [group, { key: 'editions', label: `${editions.length} editions`, entries: editions.map((edition, i) => ({ kind: `edition:${i}`, edition, index: i, label: `Open edition ${i + 1}` })) }]
    : [group]));
  const verbTestId = (kind) => `${testId}-verb-${TEST_ID_KIND[kind] ?? keepTestKind(kind) ?? kind}`;
  const trigger = (
    <ActionIcon
      {...titleProps(item, {
        menu: { item, onVerb, favourite, watched, removable, editions, onEdition, continueLabel, playingOn },
        ref: (element) => { triggerRef.current = element; },
      })}
      size={44}
      variant="subtle"
      color="gray"
      aria-label={`More actions for ${item?.title ?? 'this item'}`}
      data-testid={`${testId}-more`}
      aria-haspopup={phone ? 'dialog' : undefined}
      onClick={(event) => { event.stopPropagation(); if (phone) setSheetOpen(true); }}
    >
      <IconDotsVertical size={18} />
    </ActionIcon>
  );
  if (phone) {
    const hidden = hiddenCount;
    return (
      <>
        {!at && trigger}
        {/* The sheet is drawn inside the row it belongs to: a tap in it is not a tap on the row. */}
        <span className="item-menu-sheet" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
          <Sheet open={!!at || sheetOpen} onClose={closeSheet} title={item?.title ?? 'This item'} returnFocusRef={returnFocusRef ?? triggerRef}>
            <ul className="item-menu" role="menu" aria-label={`Actions for ${item?.title ?? 'this item'}`} data-testid={`${testId}-menu`}>
              {topEntries.map((entry, index) => renderRow(entry, index))}
              {hidden > 0 && !sheetMore && (
                <li role="none" className="item-menu__more">
                  <PlainButton role="menuitem" className="item-menu__row" data-testid={`${testId}-verb-more-more`} aria-expanded={false}
                    onClick={() => { setSheetMore(true); mediaLog.listMoreExpanded({ surface: 'item-menu', shown: topEntries.length, hidden }); }}>
                    <IconChevronDown size={18} aria-hidden /><span>{`More (${hidden})`}</span>
                  </PlainButton>
                </li>
              )}
              {sheetMore && <li role="separator" className="item-menu__divider" />}
              {sheetMore && moreGroups.map((group) => (
                <li key={group.key} role="none" className="item-menu__group" data-testid={`${testId}-group-${group.key}`}>
                  <span className="item-menu__label" id={`${testId}-group-${group.key}-label`}>{group.label}</span>
                  <ul role="group" aria-labelledby={`${testId}-group-${group.key}-label`} className="item-menu__words">
                    {group.entries.map((entry) => renderWord(entry))}
                  </ul>
                </li>
              ))}
            </ul>
          </Sheet>
        </span>
      </>
    );
  }
  const dropdownProps = { 'data-testid': `${testId}-menu`, className: 'item-menu-dropdown' };
  const inside = (
    <>
      <Menu.Label className="item-menu-dropdown__title" data-testid={`${testId}-menu-title`}>{item?.title ?? 'This item'}</Menu.Label>
      {topEntries.map((entry, index) => renderEntry(entry, index))}
      {moreGroups.length > 0 && (
        <TopMoreMenu
          items={moreGroups}
          n={0}
          getId={(group) => group.key}
          moreLabel={() => `More (${hiddenCount})`}
          testId={`${testId}-verb-more`}
          onExpand={(counts) => { setGrown((n) => n + 1); mediaLog.listMoreExpanded({ surface: 'item-menu', shown: counts.shown, hidden: hiddenCount }); }}
          renderItem={renderGroup}
        />
      )}
    </>
  );
  if (at) return <ContextMenu at={at} onClose={onClose} label={`Actions for ${item?.title ?? 'this item'}`} positionDependencies={[grown, at.x, at.y]} dropdownProps={dropdownProps}>{inside}</ContextMenu>;
  return (
    <ActionMenu
      withinPortal
      position="bottom-end"
      shadow="sm"
      // Opened whole, the menu is placed again so its last rows stay inside the window.
      positionDependencies={[grown]}
      dropdownProps={dropdownProps}
      trigger={trigger}
    >
      {inside}
    </ActionMenu>
  );
  // One of the four first verbs as a menu item (Play Next with its hold offer).
  // The first is what the row's ▶ does: the dropdown's one strong entry.
  function renderEntry(entry, index) {
    if (entry.divider) return <Menu.Divider key={entry.key ?? `divider-${index}`} />;
    if (entry.kind === 'playNext') return <PlayNextItems key="playNext" testId={testId} fire={fire} label={entry.label} />;
    return (
      <Menu.Item key={entry.kind} data-testid={verbTestId(entry.kind)} leftSection={<EntryIcon kind={entry.kind} />}
        className={index === 0 ? 'item-menu-dropdown__lead' : undefined}
        onClick={entry.kind === 'quality' ? openQuality : fire(entry.kind)}>
        <EntryWords entry={entry} />
      </Menu.Item>
    );
  }
  // What a word behind More does when picked.
  function wordTestId(entry) { return entry.edition ? `${testId}-edition-${entry.index}` : verbTestId(entry.kind); }
  function pickOf(entry) {
    if (entry.edition) return (event) => { event?.stopPropagation?.(); onEdition(entry.edition); };
    return entry.kind === 'quality' ? openQuality : fire(entry.kind);
  }
  // A group behind More in the dropdown: its label, then its entries as plain words, two to a line.
  function renderGroup(group) {
    return (
      <React.Fragment key={group.key}>
        <Menu.Label className="item-menu-dropdown__label" data-testid={`${testId}-group-${group.key}`}>{group.label}</Menu.Label>
        <div className="item-menu-dropdown__words">
          {group.entries.map((entry) => (
            <Menu.Item key={entry.kind} data-testid={wordTestId(entry)} className="item-menu-dropdown__word"
              data-wide={wideWord(entry.label) || undefined} onClick={pickOf(entry)}>
              {entry.label}
            </Menu.Item>
          ))}
        </div>
      </React.Fragment>
    );
  }
  // The same word in the phone's sheet. A pick closes the sheet first.
  function renderWord(entry) {
    return (
      <li key={entry.kind} role="none">
        <PlainButton role="menuitem" className="item-menu__row item-menu__word" data-testid={wordTestId(entry)}
          onClick={(event) => { closeSheet(); pickOf(entry)(event); }}>
          <EntryIcon kind={entry.kind} /><span>{entry.label}</span>
        </PlainButton>
      </li>
    );
  }
  // One of the four first verbs as a row of the phone's sheet. A pick closes the sheet first.
  function renderRow(entry, index) {
    if (entry.divider) return <li key={entry.key ?? `divider-${index}`} role="separator" className="item-menu__divider" />;
    if (entry.kind === 'playNext') return <PlayNextRows key="playNext" testId={testId} fire={fire} label={entry.label} close={closeSheet} />;
    const pick = (event) => { closeSheet(); (entry.kind === 'quality' ? openQuality : fire(entry.kind))(event); };
    // The first entry is what the row's ▶ does: the sheet's one filled button.
    const row = index === 0 ? (
      <li key={entry.kind} role="none" className="item-menu__lead">
        <Button variant="primary" density="compact" role="menuitem" data-testid={verbTestId(entry.kind)} onClick={pick}>
          <span className="item-menu__lead-label"><EntryIcon kind={entry.kind} /><EntryWords entry={entry} /></span>
        </Button>
      </li>
    ) : (
      <li key={entry.kind} role="none">
        <PlainButton role="menuitem" className="item-menu__row" data-testid={verbTestId(entry.kind)} onClick={pick}>
          <EntryIcon kind={entry.kind} /><EntryWords entry={entry} />
        </PlainButton>
      </li>
    );
    return row;
  }
}

export default ItemMenu;
