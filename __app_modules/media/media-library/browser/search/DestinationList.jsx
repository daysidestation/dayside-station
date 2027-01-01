// The destination list: ONE list of where a play can go, used everywhere a
// destination is chosen (owner ruling 2026-12-01, "play(dst) UX
// consolidated"):
//
//   - the header's "Plays on …" control (search/DestinationControl.jsx):
//     a pick changes where every plain ▶ plays from this browser;
//   - the ▾ of a Play control (browse/PlaySplitButton.jsx) and a right-click
//     or long press on a row's ▶ or a tile's disc (search/PlayChoice.jsx):
//     a pick plays that one item there, and the header's choice stays, unless
//     "Always play here" was ticked first: then it becomes the header's choice.
//
// Rows: the screens that can play the thing (a film never lists a speaker;
// browser tabs and this browser are not screens here), ranked by
// fleet/screenRanking.js — the screen ▶ would use, then habit weight, then
// what is on now, then by name — the top three, then More (k) in place. Each
// row says what a play there would do: "On", "Off · will wake",
// "Playing <title> · will be replaced" (a long title is cut; what the play does
// never is). Another app's screen
// (fleet/appScreens.js: a piano or Fitness kiosk) is always under More unless
// it is the current choice. Then this page (fleet/thisPage.js), always one press
// away, and, for a one-off play, "Choose several screens…" (the multi-screen
// picker).
//
// Opening the list only reads the fleet store: nothing is woken, powered or
// contacted. Logged as `dest.list-opened {current, screens, via}` and, on a
// pick, once, `dest.list-picked {from, to, via, rank, oneOff}`.
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Menu } from '@mantine/core';
import { IconAppWindow, IconCheck, IconChevronDown, IconDevicesPlus, IconSquare, IconSquareCheck, IconX } from '@tabler/icons-react';
import { Skeleton, SkeletonText, dataOutcome } from '@/lib/ui';
import { useDismissLayer } from '@/lib/ui/dismiss/useDismissLayer.js';
import { splitTopMore } from '@/lib/ui/splitTopMore.js';
import { CastTargetContext } from "../cast/CastTargetProvider.jsx";
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { PlainButton } from "../shared/PlainButton.jsx";
import { findDevice } from "../fleet/findDevice.js";
import { deviceName } from "../fleet/deviceDisplay.js";
import { statusIn } from "../fleet/fleetStatus.js";
import { deviceRowIcon } from "../fleet/deviceIcon.js";
import { thisPage } from "../fleet/thisPage.js";
import { rankScreens, SCREEN_TOP_N, isBrowserDevice } from "../fleet/screenRanking.js";
import { isAppScreen } from "../fleet/appScreens.js";
import { pickerStatus, stillPlays, STILL_PLAYS } from "../cast/castCopy.js";
import { aimKey } from "../habits/aimKey.js";
import { canPlayOn, deviceWords, unableWords } from "../habits/playDestination.js";
import { itemKind } from "../habits/mediaHabits.js";
import { usePlayDestination } from "../habits/usePlayDestination.js";
import mediaLog from "../logging/mediaLog.js";
import { useOpenWindow } from '../cast/useOpenWindow.js';
import { MENU_LABELS } from '../actions/itemMenuTable.js';
import { ReadSlot } from '../shared/ReadSlot.jsx';

const NO_IDS = Object.freeze([]);
const FILM = Object.freeze({ type: 'movie' });
export const HERE_ROW_ID = 'local';
// Above the search results (Mantine popover layer, 300) and the item dialogs.
const LIST_Z_INDEX = 600;
const LIST_EDGE_PX = 5;
const PLAYS_HERE = Object.freeze({ text: 'Plays here', tone: 'idle' });

/** How far from each side the list stays: its usual gap, past any notch (the variables are in ds.scss). */
function insideSafeArea() {
  const page = getComputedStyle(document.documentElement);
  const inset = (side) => (parseFloat(page.getPropertyValue(`--browser-safe-area-${side}`)) || 0) + LIST_EDGE_PX;
  return { left: inset('left'), right: inset('right'), top: inset('top'), bottom: inset('bottom') };
}

/**
 * The screens a list offers for `item` (a film when null), ranked. Pure.
 * Browser tabs and this browser are left out (this page is its own row);
 * another app's screen is never a preferred (top) screen.
 */
export function destinationScreens({ devices = [], item = null, localId = null, usualIds = [], weights = null, screens: known } = {}) {
  const kind = item ? itemKind(item) : 'video';
  const screens = (devices ?? []).filter((d) => d?.id && d.id !== localId && !isBrowserDevice(d) && canPlayOn(d, kind, deviceWords(d, known)));
  const preferred = (usualIds ?? []).filter((id) => !screens.some((d) => d.id === id && isAppScreen(d)));
  return rankScreens(screens, { preferredIds: preferred, weights });
}

/** Two parts of one line: how the screen is now, and what a play would do about it. */
const consequence = (now, then, tone) => ({ text: `${now} · ${then}`, now, then, tone, disabled: false });

/**
 * What a play on this screen would do, in words. Pure. `status`: what is known of it (`statusIn`, fleet/fleetStatus.js).
 * @returns {{ text: string, now?: string, then?: string, tone: 'idle'|'off'|'active', disabled: boolean }}
 *   `now` and `then`: the two parts of `text`, when it has two.
 */
export function destinationConsequence({ entry = null, status, contentId = null, oneOff = false } = {}) {
  const plain = pickerStatus(entry, status);
  // A phone whose app is closed: a play sent now would sit unheard. It may still be the lasting choice.
  if (status.needsApp) return { text: plain.text, tone: 'off', disabled: oneOff };
  if (plain.tone === 'off') return consequence(plain.text, 'will wake', 'off');
  if (plain.tone === 'active') {
    const snap = entry?.snapshot;
    const title = snap?.currentItem?.title ?? '';
    const paused = snap?.state === 'paused';
    if (contentId && snap?.currentItem?.contentId === contentId) {
      return consequence(paused ? 'Paused on this' : 'Playing this', 'will start over', 'active');
    }
    return consequence(`${paused ? 'Paused on' : 'Playing'} ${title}`, 'will be replaced', 'active');
  }
  return { text: plain.text, tone: 'idle', disabled: false };
}

/** The checked row: an aim's key, this page ('local'), or null (▶ asks). */
export function currentRowId(destination) {
  if (!destination) return null;
  if (destination.source === 'ask') return null;
  return aimKey(destination.targetIds ?? NO_IDS);
}

const noSubscribe = () => () => {};
const noEntry = () => null;

/** This screen's live fleet entry, without ever asking the screen anything. */
function useLiveEntry(deviceId) {
  const store = useContext(FleetContext)?.store ?? null;
  const subscribe = useCallback(
    (cb) => (store?.subscribeDevice ? store.subscribeDevice(deviceId, cb) : noSubscribe()),
    [store, deviceId],
  );
  const get = useCallback(() => (store?.getEntry ? store.getEntry(deviceId) : noEntry()), [store, deviceId]);
  return useSyncExternalStore(subscribe, get, get);
}

function RowBody({ name, state, testId }) {
  return (
    <span className="media-dest-list-row-text">
      <span className="media-dest-list-row-name">{name}</span>
      <span className="media-dest-list-row-status" data-tone={state.tone} data-testid={testId}>
        {state.then ? <>
          <span className="media-dest-list-row-now">{state.now}</span>
          <span className="media-dest-list-row-then"><span className="media-dest-list-row-dot"> · </span><span>{state.then}</span></span>
        </> : state.text}
      </span>
    </span>
  );
}

function ScreenRow({ device, checked, rank, onPick, testId, contentId, oneOff, moreRow }) {
  const entry = useLiveEntry(device.sourceId ?? device.id);
  const state = destinationConsequence({ entry, status: statusIn(useContext(FleetContext), device, entry), contentId, oneOff });
  const Icon = deviceRowIcon(device);
  return (
    <Menu.Item
      data-testid={`${testId}-row-${device.id}`}
      data-app-screen={isAppScreen(device) ? device.appScreen : undefined}
      data-more-row={moreRow || undefined}
      className="media-dest-list-row"
      data-current={checked || undefined}
      aria-current={checked ? 'true' : undefined}
      disabled={state.disabled}
      leftSection={<Icon size={18} stroke={1.6} aria-hidden />}
      rightSection={checked ? <IconCheck size={16} stroke={2.2} aria-label="Current" /> : null}
      onClick={() => onPick([device.id], rank)}
    >
      <RowBody name={deviceName(device)} state={state} testId={`${testId}-status-${device.id}`} />
    </Menu.Item>
  );
}

/** The first devices before they are known. */
export function DestinationRowsShape() {
  return Array.from({ length: SCREEN_TOP_N }, (_, i) => (
    <Menu.Item key={i} component="div" disabled aria-hidden="true" className="media-dest-list-row" leftSection={<Skeleton circle height="1.125rem" />}>
      <span className="media-dest-list-row-text">
        <span className="media-dest-list-row-name"><SkeletonText width={i % 2 ? '7em' : '9em'} /></span>
        <span className="media-dest-list-row-status"><SkeletonText width="5em" /></span>
      </span>
    </Menu.Item>
  ));
}

/** A line of the list that is ticked: the menu names each of its lines `menuitem`, so the role is set over it. */
const TickRow = React.forwardRef((props, ref) => <PlainButton {...props} ref={ref} role="menuitemcheckbox" />);
TickRow.displayName = 'TickRow';

/** On open: the current row, else the first. */
function focusCurrentRow(dropdown) {
  if (!dropdown) return;
  const row = dropdown.querySelector('[role="menuitem"][aria-current="true"]')
    ?? dropdown.querySelector('[role="menuitem"]:not([data-disabled])');
  (row ?? dropdown).focus({ preventScroll: true });
}

/**
 * @param {object} p
 * @param {boolean} p.opened
 * @param {(open: boolean) => void} p.onOpenChange
 * @param {React.ReactElement} p.target - the control the list hangs from
 * @param {object|null} [p.pageItem] - filters a lasting header choice without starting playback
 * @param {object|null} [p.item] - the item a one-off pick plays (kind-filters the screens); null: the header
 * @param {string|null} [p.checkedId] - the row to tick (currentRowId)
 * @param {(ids: string[], ctx: {rank: number}) => void} p.onPick
 * @param {(() => void)|null} [p.onChooseSeveral] - offers "Choose several screens…"
 * @param {string} [p.heading]
 * @param {string} p.via - for the log: 'header' | 'play-control' | 'row' | 'tile'
 * @param {boolean} [p.openOnTargetClick] - false: only the caller opens it (a row ▶'s click plays)
 * @param {React.RefObject|null} [p.returnFocusRef] - where focus goes on close (else the target)
 */
export function DestinationMenu({
  opened, onOpenChange, target, item = null, pageItem = null, checkedId = null, onPick, onChooseSeveral = null,
  heading = 'Plays on', via, openOnTargetClick = true, returnFocusRef = null,
  testId = 'dest-list', position = 'bottom-end',
}) {
  const fleet = useContext(FleetContext);
  const oneOff = item != null;
  const lasting = useContext(CastTargetContext);
  const setLasting = lasting?.setTargets;
  const [always, setAlways] = useState(false);
  const { destinationFor, screenWeightsFor } = usePlayDestination({ aimIds: NO_IDS, here: false });
  // The header filters by the open page but still sets a lasting choice.
  const subject = item ?? pageItem ?? FILM;
  const usual = destinationFor(subject);
  // With what is chosen now: why it is passed over for this item, when it is.
  const why = unableWords(usePlayDestination().destinationFor(subject), itemKind(subject));
  const usualKey = usual.source === 'learned' ? usual.targetIds.join(',') : '';
  const weights = screenWeightsFor(subject);
  const devices = fleet?.devices ?? NO_IDS;
  const known = fleet?.registry?.byId;
  const localId = fleet?.identity?.deviceId ?? null;
  const screens = useMemo(
    () => destinationScreens({ devices, item: subject, localId, usualIds: usualKey ? usualKey.split(',') : NO_IDS, weights, screens: known }),
    [devices, subject, localId, usualKey, weights, known],
  );
  // Top three ordinary screens; another app's screen only ever under More
  // (shown on top only while it is the current choice).
  const split = useMemo(() => {
    const ordinary = screens.filter((d) => !isAppScreen(d));
    const apps = screens.filter((d) => isAppScreen(d));
    const keep = checkedId && checkedId !== HERE_ROW_ID ? [checkedId] : [];
    const parts = splitTopMore(ordinary, { n: SCREEN_TOP_N, keepIds: keep });
    const appsOnTop = apps.filter((d) => keep.includes(d.id));
    return {
      top: rankScreens([...parts.top, ...appsOnTop], { preferredIds: screens.map((d) => d.id) }),
      more: [...parts.more, ...apps.filter((d) => !keep.includes(d.id))],
    };
  }, [screens, checkedId]);
  const [expanded, setExpanded] = useState(false);
  const dropdownRef = useRef(null);
  // A stable ref: React calls it when the dropdown mounts (once per opening)
  // and unmounts, never on a re-render, so a fleet update while the list is
  // open does not pull focus back to the ticked row.
  const attachDropdown = useCallback((node) => {
    dropdownRef.current = node;
    if (node) focusCurrentRow(node);
  }, []);
  const focusFirstMore = useRef(false);
  useEffect(() => { if (!opened) { setExpanded(false); setAlways(false); } }, [opened]);
  useLayoutEffect(() => {
    if (!expanded || !focusFirstMore.current) return;
    focusFirstMore.current = false;
    dropdownRef.current?.querySelector('[data-more-row]')?.focus({ preventScroll: false });
  }, [expanded]);

  const close = useCallback((refocus = true) => {
    onOpenChange(false);
    if (refocus) returnFocusRef?.current?.focus?.({ preventScroll: true });
  }, [onOpenChange, returnFocusRef]);
  useDismissLayer(opened, close);

  useEffect(() => {
    if (!opened) return;
    mediaLog.destListOpened({ current: checkedId, screens: screens.length + 1, via, oneOff });
    // Logged once per opening; the list's contents moving while open is not a new open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  const pick = useCallback((ids, rank) => {
    mediaLog.destListPicked({ from: checkedId ?? 'none', to: aimKey(ids), via, rank, oneOff: oneOff && !always, contentId: item?.id ?? null });
    close(true);
    if (always) setLasting(ids);
    onPick(ids, { rank });
  }, [checkedId, via, oneOff, item, close, onPick, always, setLasting]);

  // What Always play here made lasting can be ended where it was made. Nothing is played.
  const lastingIds = lasting?.targetIds ?? NO_IDS;
  const lastingName = lastingIds.map((id) => findDevice(devices, id)).every(Boolean)
    ? lastingIds.map((id) => deviceName(findDevice(devices, id))).join(' and ') : 'the device you chose';
  const stopAlways = () => {
    mediaLog.destListPicked({ from: aimKey(lastingIds), to: aimKey(NO_IDS), via, rank: 0, oneOff: false, contentId: item?.id ?? null });
    close(true);
    setLasting(NO_IDS);
  };

  const onDropdownKeys = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') {
      // Tab is never captured: the list closes and focus moves on as usual.
      close(false);
    }
  };

  // Moved sideways off a notch or a rounded edge, as the header itself is, and
  // no taller than the room beside its control: a longer list scrolls.
  const middlewares = useMemo(() => {
    const padding = opened ? insideSafeArea() : LIST_EDGE_PX;
    return { flip: true, shift: { padding }, size: { padding } };
  }, [opened]);
  const here = thisPage();
  const newWindow = useOpenWindow();
  const ranked = [...split.top, ...split.more];
  const someUnsure = opened && fleet?.statesKnown !== false && (expanded ? ranked : split.top)
    .some((device) => stillPlays(statusIn(fleet, device, fleet?.store?.getEntry?.(device.sourceId ?? device.id) ?? null)));
  const rankOf = (device) => ranked.indexOf(device) + 1;
  return (
    <Menu
      opened={opened}
      onChange={(next) => {
        if (next) { if (openOnTargetClick) onOpenChange(true); return; }
        close(false);
      }}
      position={position}
      offset={4}
      withinPortal
      zIndex={LIST_Z_INDEX}
      middlewares={middlewares}
      closeOnEscape={false}
      trapFocus={false}
      returnFocus={false}
      transitionProps={{ duration: 0 }}
    >
      <Menu.Target>{target}</Menu.Target>
      <Menu.Dropdown
        data-testid={testId}
        className="media-dest-list"
        ref={attachDropdown}
        onKeyDownCapture={onDropdownKeys}
        // A press in the list is inside whatever surface opened it (an open search stays open).
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
      >
        <Menu.Label>{heading}</Menu.Label>
        {oneOff && why && <p className="media-dest-list-note" data-testid={`${testId}-why`}>{why}</p>}
        {oneOff && setLasting && (
          <Menu.Item
            data-testid={`${testId}-always`}
            component={TickRow}
            className="media-dest-list-always"
            aria-checked={always}
            closeMenuOnClick={false}
            leftSection={always ? <IconSquareCheck size={18} stroke={1.6} aria-hidden /> : <IconSquare size={18} stroke={1.6} aria-hidden />}
            onClick={(event) => { event.stopPropagation?.(); setAlways((on) => !on); }}
          >
            Always play here
          </Menu.Item>
        )}
        {devices.length === 0 && (fleet?.loading || fleet?.error) && (
          <ReadSlot componentId="DestinationList.DestinationMenu" regionId="DestinationRows" name="the devices" error={fleet.error} onSignIn={() => close(false)} outcome={dataOutcome({ loading: fleet.loading && !fleet.unread?.list, error: fleet.error || fleet.unread?.list })}
            placeholder={DestinationRowsShape} onRetry={fleet.retryList ?? fleet.refresh} />
        )}
        {split.top.map((device) => (
          <ScreenRow key={device.id} device={device} checked={checkedId === device.id} rank={rankOf(device)}
            onPick={pick} testId={testId} contentId={item?.id ?? null} oneOff={oneOff} />
        ))}
        {split.more.length > 0 && !expanded && (
          <Menu.Item
            data-testid={`${testId}-more`}
            className="ds-top-more"
            closeMenuOnClick={false}
            aria-expanded={false}
            rightSection={<IconChevronDown size={14} aria-hidden />}
            onClick={(event) => {
              event.stopPropagation?.();
              focusFirstMore.current = true;
              setExpanded(true);
              mediaLog.listMoreExpanded({ surface: 'dest-list', shown: split.top.length, hidden: split.more.length });
            }}
          >
            {`More (${split.more.length})`}
          </Menu.Item>
        )}
        {expanded && split.more.length > 0 && <Menu.Divider />}
        {expanded && split.more.map((device) => (
          <ScreenRow key={device.id} device={device} checked={checkedId === device.id} rank={rankOf(device)}
            onPick={pick} testId={testId} contentId={item?.id ?? null} oneOff={oneOff} moreRow />
        ))}
        {someUnsure && <p className="media-dest-list-note" data-testid={`${testId}-still`}>{STILL_PLAYS}</p>}
        <Menu.Divider />
        <Menu.Item
          data-testid={`${testId}-row-${HERE_ROW_ID}`}
          className="media-dest-list-row"
          data-current={checkedId === HERE_ROW_ID || undefined}
          aria-current={checkedId === HERE_ROW_ID ? 'true' : undefined}
          leftSection={<here.Icon size={18} stroke={1.6} aria-hidden />}
          rightSection={checkedId === HERE_ROW_ID ? <IconCheck size={16} stroke={2.2} aria-label="Current" /> : null}
          onClick={() => pick(NO_IDS, ranked.length + 1)}
        >
          <RowBody name={here.name} state={PLAYS_HERE} />
        </Menu.Item>
        {oneOff && newWindow.offered && (
          <Menu.Item
            data-testid={`${testId}-window`}
            className="media-dest-list-several"
            leftSection={<IconAppWindow size={16} stroke={1.6} aria-hidden />}
            onClick={() => { close(true); newWindow.open({ id: item.id ?? item.contentId, title: item.title }); }}
          >
            {MENU_LABELS.openWindow}
          </Menu.Item>
        )}
        {onChooseSeveral && (
          <Menu.Item
            data-testid={`${testId}-several`}
            className="media-dest-list-several"
            leftSection={<IconDevicesPlus size={16} stroke={1.6} aria-hidden />}
            onClick={() => {
              // Not a change yet: the several-screens picker logs its own send.
              close(false);
              onChooseSeveral();
            }}
          >
            {always ? 'Choose several screens, just this once…' : 'Choose several screens…'}
          </Menu.Item>
        )}
        {/* Last: a list that opens on its first device must never open on this. */}
        {oneOff && setLasting && lastingIds.length > 0 && (
          <Menu.Item data-testid={`${testId}-stop-always`} className="media-dest-list-always" leftSection={<IconX size={18} stroke={1.6} aria-hidden />} onClick={stopAlways}>
            {`Don’t always play on ${lastingName}`}
          </Menu.Item>
        )}
      </Menu.Dropdown>
    </Menu>
  );
}

export default DestinationMenu;
