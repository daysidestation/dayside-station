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
// titles and the Play beside it. Either way each entry is a mark and its
// words, the four verbs first and the rest behind More (k).
import React, { useRef, useState } from 'react';
import { ActionIcon, Menu } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { ActionMenu } from '@/lib/ui/ActionMenu.jsx';
import { Sheet } from '@/lib/ui/Sheet.jsx';
import {
  IconAdjustments, IconArrowsShuffle, IconCast, IconChevronDown, IconDeviceMobile, IconDeviceRemote, IconDeviceLaptop, IconDotsVertical,
  IconEye, IconEyeOff, IconHeart, IconHeartFilled, IconInfoCircle, IconPlayerPlay, IconPlayerTrackNext, IconPlaylist,
  IconPlaylistAdd, IconPlaylistX, IconRowInsertTop,
} from '@tabler/icons-react';
import { Button } from '@/lib/ui/Button.jsx';
import { PlainButton } from "../shared/PlainButton.jsx";
import { isCollection } from "./useItemVerbs.jsx";
import { isShowItem } from "../search/showOn.js";
import { usePressHoldOffer } from "../../../../../frontend/src/lib/ui/usePressHoldOffer.js";
import mediaLog from "../logging/mediaLog.js";
import { usePlayDestination } from "../habits/usePlayDestination.js";
import { itemMenuEntries, menuItemKind, MENU_LABELS, splitItemMenu } from "../actions/itemMenuTable.js";
import { offersShuffle } from "../../../../../__capabilities/content-catalog/browser/kind-labels.mjs";
import { TopMoreMenu } from '@/lib/ui/TopMore.jsx';
import { usePhoneKeeps } from "../cast/usePhoneKeeps.jsx";
import "./ItemMenu.scss";

// The mark beside each verb. A Keep on Phone entry carries its target in the kind.
const ENTRY_ICON = {
  continue: IconPlayerPlay, playNow: IconPlayerPlay, playHere: IconDeviceLaptop, openScreen: IconDeviceRemote, shuffle: IconArrowsShuffle,
  playNext: IconPlayerTrackNext, playFirst: IconRowInsertTop, playNextFront: IconRowInsertTop, add: IconPlaylistAdd, playOn: IconCast, addOn: IconPlaylist,
  quality: IconAdjustments, details: IconInfoCircle, favourite: IconHeart, unfavourite: IconHeartFilled,
  watched: IconEye, unwatched: IconEyeOff, hide: IconPlaylistX,
};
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
}) {
  const quality = usePlaybackQuality();
  const triggerRef = useRef(null);
  const collection = isCollection(item);
  const phoneKeeps = usePhoneKeeps();
  // A phone has no room beside the row: the menu is a sheet from the bottom.
  const phone = useMediaQuery('(max-width: 600px)') ?? false;
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMore, setSheetMore] = useState(false);
  const closeSheet = () => { setSheetOpen(false); setSheetMore(false); };
  const [grown, setGrown] = useState(0);
  // The menu's plays and queue verbs go where the tile's ▶ goes; say so.
  const { labelsFor, destinationFor } = usePlayDestination();
  const elsewhere = destinationFor(item).targetIds.length > 0;
  const named = labelsFor(item);
  const fire = (kind) => (event) => { event?.stopPropagation?.(); onVerb(kind); };
  const openQuality = event => {
    event.stopPropagation();
    triggerRef.current?.focus({ preventScroll: true });
    quality.openForItem(item);
  };
  // Addendum item 7: the entries and their words come from the one table.
  // Smart long lists: Play / Continue, Play on…, Play Next, Add to Queue,
  // then the rest behind this menu's More.
  const entries = splitItemMenu(itemMenuEntries({
    surface: 'tile',
    kind: menuItemKind({ collection, show: isShowItem(item) }),
    shuffle: offersShuffle(item),
    where: { elsewhere, short: named.short, sentence: named.sentence },
    playingOn, continueLabel, favourite, watched, removable,
    quality: !!quality && supportsQualityOverrides(item),
    keep: phoneKeeps.forItem(item).entries,
  }));
  const topEntries = entries.filter((entry) => !entry.more);
  const moreEntries = entries.filter((entry) => entry.more)
    .map((entry, index) => (entry.divider ? { ...entry, key: `more-divider-${index}` } : entry));
  const hasEditions = Array.isArray(editions) && editions.length > 1 && onEdition;
  const verbTestId = (kind) => `${testId}-verb-${TEST_ID_KIND[kind] ?? keepTestKind(kind) ?? kind}`;
  const trigger = (
    <ActionIcon
      ref={triggerRef}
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
    const hidden = moreEntries.filter((entry) => !entry.divider).length;
    return (
      <>
        {trigger}
        {/* The sheet is drawn inside the row it belongs to: a tap in it is not a tap on the row. */}
        <span className="item-menu-sheet" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
          <Sheet open={sheetOpen} onClose={closeSheet} title={item?.title ?? 'This item'} returnFocusRef={triggerRef}>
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
              {sheetMore && moreEntries.map((entry, index) => renderRow(entry, topEntries.length + index))}
            </ul>
          </Sheet>
        </span>
      </>
    );
  }
  return (
    <ActionMenu
      withinPortal
      position="bottom-end"
      shadow="sm"
      // Opened whole, the menu is placed again so its last rows stay inside the window.
      positionDependencies={[grown]}
      middlewares={{ flip: true, shift: { crossAxis: true, padding: 8 } }}
      dropdownProps={{ 'data-testid': `${testId}-menu`, className: 'item-menu-dropdown' }}
      trigger={trigger}
    >
      <Menu.Label className="item-menu-dropdown__title" data-testid={`${testId}-menu-title`}>{item?.title ?? 'This item'}</Menu.Label>
      {topEntries.map((entry, index) => renderEntry(entry, index))}
      {moreEntries.length > 0 && (
        <TopMoreMenu
          items={moreEntries}
          n={0}
          getId={(entry) => entry.key ?? entry.kind}
          isSeparator={(entry) => !!entry.divider}
          testId={`${testId}-verb-more`}
          onExpand={(counts) => { setGrown((n) => n + 1); mediaLog.listMoreExpanded({ surface: 'item-menu', ...counts }); }}
          renderItem={renderEntry}
        />
      )}
    </ActionMenu>
  );
  // One entry as a menu item (Play Next with its hold offer; Open detail with its editions).
  function renderEntry(entry, index) {
    if (entry.divider) return <Menu.Divider key={entry.key ?? `divider-${index}`} />;
    if (entry.kind === 'playNext') return <PlayNextItems key="playNext" testId={testId} fire={fire} label={entry.label} />;
    const item_ = (
      <Menu.Item key={entry.kind} data-testid={verbTestId(entry.kind)} leftSection={<EntryIcon kind={entry.kind} />}
        onClick={entry.kind === 'quality' ? openQuality : fire(entry.kind)}>
        {entry.label}
      </Menu.Item>
    );
    if (entry.kind !== 'details' || !hasEditions) return item_;
    return (
      <React.Fragment key="details">
        {item_}
        <Menu.Divider />
        <Menu.Label>{editions.length} editions</Menu.Label>
        {editions.map((edition, i) => (
          <Menu.Item
            key={edition.id}
            data-testid={`${testId}-edition-${i}`}
            leftSection={<EntryIcon kind="details" />}
            onClick={(event) => { event?.stopPropagation?.(); onEdition(edition); }}
          >
            {`Open edition ${i + 1}`}
          </Menu.Item>
        ))}
      </React.Fragment>
    );
  }
  // The same entry as a row of the phone's sheet. A pick closes the sheet first.
  function renderRow(entry, index) {
    if (entry.divider) return <li key={entry.key ?? `divider-${index}`} role="separator" className="item-menu__divider" />;
    if (entry.kind === 'playNext') return <PlayNextRows key="playNext" testId={testId} fire={fire} label={entry.label} close={closeSheet} />;
    const pick = (event) => { closeSheet(); (entry.kind === 'quality' ? openQuality : fire(entry.kind))(event); };
    // The first entry is what the row's ▶ does: the sheet's one filled button.
    const row = index === 0 ? (
      <li key={entry.kind} role="none" className="item-menu__lead">
        <Button variant="primary" density="compact" role="menuitem" data-testid={verbTestId(entry.kind)} onClick={pick}>
          <span className="item-menu__lead-label"><EntryIcon kind={entry.kind} />{entry.label}</span>
        </Button>
      </li>
    ) : (
      <li key={entry.kind} role="none">
        <PlainButton role="menuitem" className="item-menu__row" data-testid={verbTestId(entry.kind)} onClick={pick}>
          <EntryIcon kind={entry.kind} /><span>{entry.label}</span>
        </PlainButton>
      </li>
    );
    if (entry.kind !== 'details' || !hasEditions) return row;
    return (
      <React.Fragment key="details">
        {row}
        <li role="separator" className="item-menu__divider" />
        <li role="none" className="item-menu__label">{editions.length} editions</li>
        {editions.map((edition, i) => (
          <li key={edition.id} role="none">
            <PlainButton role="menuitem" className="item-menu__row" data-testid={`${testId}-edition-${i}`}
              onClick={(event) => { event?.stopPropagation?.(); closeSheet(); onEdition(edition); }}>
              <EntryIcon kind="details" /><span>{`Open edition ${i + 1}`}</span>
            </PlainButton>
          </li>
        ))}
      </React.Fragment>
    );
  }
}

export default ItemMenu;
