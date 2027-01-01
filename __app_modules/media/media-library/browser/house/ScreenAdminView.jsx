// frontend/src/modules/Media/house/ScreenAdminView.jsx
// Screen admin (RQ-HOUSE-08, HOUSE.6a): every screen the household knows,
// under its name and room. Add a screen; name it and place it; merge a
// duplicate into its earlier self (confirm first, Unmerge afterwards); retire
// a screen after seeing which routines point at it; restore a retired one.
// What each does now is said in the words Devices has (fleet/fleetStatus.js).
// Screens silent for 30 days fold into "Not seen lately".
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useRefreshableRead } from '@/lib/hooks/useRefreshableRead.js';
import { useKeyedSubmission } from '@/lib/ui/useKeyedSubmission.js';
import { Button, Group, List, Radio, Stack, Text, TextInput, Title } from '@mantine/core';
import { IconArchive, IconArrowBackUp, IconArrowMerge, IconChevronDown, IconDeviceMobile, IconEdit, IconPlus } from '@tabler/icons-react';
import { useFleetContext } from "../fleet/useFleetContext.js";
import { DeviceIcon } from "../fleet/DeviceIcon.jsx";
import { screenStatus } from "../fleet/fleetStatus.js";
import { ConfirmModal } from '@/lib/ui/ConfirmModal.jsx';
import { Skeleton, SkeletonText, dataOutcome } from '@/lib/ui';
import { ErrorState } from '@/lib/ui/states.jsx';
import { PlainButton } from "../shared/PlainButton.jsx";
import { useEnded } from "../shared/waits.jsx";
import { LIST_WAIT_MS, READ_WAIT_MS } from "../fleet/useConnection.js";
import { isPlaceholderName } from "../identity/browserIdentity.js";
import mediaLog from "../logging/mediaLog.js";
import { RenameScreenDialog } from "./RenameScreenDialog.jsx";
import { RoomNeighboursSection } from "./RoomNeighboursSection.jsx";
import { useScreenAdmin } from "./useScreenAdmin.js";
import { clockTime, wasNameLabel } from "./houseCopy.js";
import houseLog from "./houseLog.js";
import "./House.scss";
import { ReadSlot } from '../shared/ReadSlot.jsx';

const KIND_ORDER = ['screen', 'added', 'browser', 'other'];
const KIND_GROUP = {
  screen: 'Set up in the house config', added: 'Added here', browser: 'Browsers using the app', other: 'Other devices',
};
// An opened fold shows the screens people named (the first ten) and the three newest days of browsers
// nobody named; what is older is one more line, "Earlier", which opens in place.
const FOLD_ROWS_SHOWN = 10;
const FOLD_DAYS_SHOWN = 3;

/** What the device does now, in the words Devices has for it. One that never answered but played says when. */
function StateLine({ screen, status }) {
  const played = !screen.lastSeen && status.is === 'unsure' && clockTime(screen.lastPlayed);
  return <span className="screens-seen"><span data-testid="screen-admin-state">{status.doing}</span>{played && `, last played ${played}`}</span>;
}

/** A folded row's day ("Nov 21", with the year when it is not this one) and its time on that day. */
function seenDay(iso, now = Date.now()) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return '';
  const date = new Date(t);
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });
}
function seenTime(screen) {
  return timeOfDay(lastSignOf(screen));
}
const retiredAtOf = (row) => row.retiredAt;

const time = (iso) => { const t = Date.parse(iso ?? ''); return Number.isFinite(t) ? t : 0; };
/** When a device last gave any sign: heard from, or a play on it. */
const lastSignOf = ({ lastSeen, lastPlayed }) => (time(lastPlayed) > time(lastSeen) ? lastPlayed : lastSeen);
/** Those that are on first (by name: they all report every few seconds), then the most recently seen. */
const byPresence = (isOn) => (a, b) => (Number(isOn(b)) - Number(isOn(a)))
  || (isOn(a) ? 0 : time(lastSignOf(b)) - time(lastSignOf(a))) || String(a.name).localeCompare(String(b.name));
const isNameless = (screen) => screen.kind === 'browser' && isPlaceholderName(screen.name);

function ScreenItem({ screen, admin, others, aliasNames, open, onToggle, onRename, onMerge, onRetire, day, status }) {
  // In a fold (day given) a row is one line: its day (said once per day), the name, the time.
  const folded = day !== undefined;
  const names = { ...aliasNames, ...(screen.aliasNames || {}) };
  const [error, setError] = useState(null);
  const { pending: unmerging, run: submitUnmerge } = useKeyedSubmission();
  const was = wasNameLabel(screen);
  const aliases = Array.isArray(screen.aliases) ? screen.aliases : [];
  const online = status.is === 'on';
  const unmerge = (aliasId) => submitUnmerge(aliasId, async () => {
    setError(null);
    const result = await admin.unmerge(aliasId);
    if (!result.ok) setError(result.code === 'NOT_MERGED' ? 'That duplicate is no longer merged.' : `Couldn't unmerge: ${result.error}`);
  });
  return (
    <li className="house-item screens-row" data-testid={`screen-admin-item-${screen.id}`} data-online={online || undefined} data-open={open || undefined}>
      <PlainButton className="screens-row-toggle" aria-expanded={open} data-testid={`screen-admin-open-${screen.id}`}
        onClick={() => onToggle(screen.id)}>
        {folded
          ? <span className="screens-day">{day}</span>
          : <span className="screens-kind">{screen.type === 'phone' ? <IconDeviceMobile size={18} aria-hidden /> : <DeviceIcon device={screen} size={18} />}</span>}
        <span className="house-item-head">
          <span className="screens-name">{screen.name}</span>
          {was && <span className="house-was-name">{was}</span>}
          {aliases.length > 0 && (
            <span className="screens-merged">{aliases.length === 1 ? 'includes 1 merged duplicate' : `includes ${aliases.length} merged duplicates`}</span>
          )}
        </span>
        <span className="screens-room">{screen.room || ''}</span>
        {folded ? <span className="screens-seen">{seenTime(screen) || status.doing}</span> : <StateLine screen={screen} status={status} />}
        <IconChevronDown className="screens-chevron" size={16} aria-hidden />
      </PlainButton>
      {open && (
        <div className="screens-row-panel">
          {aliases.length > 0 && (
            <ul className="screens-aliases" data-testid={`screen-admin-aliases-${screen.id}`}>
              {aliases.map((aliasId, i) => (
                <li key={aliasId}>
                  <span>Includes {names[aliasId] ?? `merged duplicate ${i + 1}`}</span>
                  <Button size="compact-sm" variant="subtle" color="gray" className="house-action" leftSection={<IconArrowBackUp size={14} aria-hidden />}
                    data-testid={`screen-admin-unmerge-${aliasId}`} disabled={unmerging.has(aliasId)} onClick={() => unmerge(aliasId)}>
                    Unmerge
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {error && <Text size="sm" className="house-tone--failed" role="alert">{error}</Text>}
          <div className="house-item-actions">
            <Button size="compact-sm" variant="subtle" color="gray" className="house-action" leftSection={<IconEdit size={14} aria-hidden />}
              data-testid={`screen-admin-rename-${screen.id}`} onClick={() => onRename(screen)}>
              Name and room
            </Button>
            {screen.kind !== 'screen' && others.length > 0 && (
              <Button size="compact-sm" variant="subtle" color="gray" className="house-action" leftSection={<IconArrowMerge size={14} aria-hidden />}
                data-testid={`screen-admin-merge-${screen.id}`} onClick={() => onMerge(screen)}>
                Merge into…
              </Button>
            )}
            <Button size="compact-sm" variant="subtle" color="gray" className="house-action" leftSection={<IconArchive size={14} aria-hidden />}
              data-testid={`screen-admin-retire-${screen.id}`} onClick={() => onRetire(screen)}>
              Remove
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

function AddScreenForm({ admin }) {
  const [name, setName] = useState('');
  const [room, setRoom] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState(null);
  const nameField = useRef(null);
  const add = async (override) => {
    const requestedName = (override ?? name).trim();
    if (busy) return;
    // With no name yet the button leads to the field that needs one.
    if (!requestedName) { nameField.current?.focus(); return; }
    setBusy(true);
    const result = await admin.addScreen({ name: requestedName, room });
    setBusy(false);
    if (result.ok) { setName(''); setRoom(''); setAnswer(null); } else setAnswer(result);
  };
  return (
    <section className="screens-add" aria-labelledby="screen-admin-add-title" data-testid="screen-admin-add">
      <Title order={2} id="screen-admin-add-title">Add a device</Title>
      <form className="screens-add-form" onSubmit={event => { event.preventDefault(); add(); }}>
        <TextInput label="Name" size="sm" value={name} disabled={busy} onChange={(e) => { setName(e.currentTarget.value); setAnswer(null); }}
          data-testid="screen-admin-add-name" className="screens-add-name" ref={nameField} />
        <TextInput label="Room" size="sm" value={room} disabled={busy} onChange={(e) => setRoom(e.currentTarget.value)}
          data-testid="screen-admin-add-room" className="screens-add-room" />
        <Button type="submit" size="sm" className="house-action" leftSection={<IconPlus size={16} aria-hidden />} loading={busy}
          data-testid="screen-admin-add-save">
          Add device
        </Button>
      </form>
      {answer?.code === 'NAME_TAKEN' && (
        <Group gap="xs" role="alert">
          <Text size="sm">“{name.trim()}” is already taken.</Text>
          {answer.suggestion && (
            <Button type="button" size="xs" variant="light" className="house-action" data-testid="screen-admin-add-suggestion" disabled={busy} onClick={() => { setName(answer.suggestion); add(answer.suggestion); }}>
              Use “{answer.suggestion}”
            </Button>
          )}
        </Group>
      )}
      {answer && answer.code !== 'NAME_TAKEN' && (
        <Text size="sm" className="house-tone--failed" role="alert">Couldn't add the device. {answer.error}</Text>
      )}
    </section>
  );
}

/**
 * A folded group: closed until asked for, newest first. Opened, it shows the screens people named (the first
 * ten) and the three newest days of browsers nobody named; the rest are one line, "Earlier · 76 unnamed
 * browsers, back to Oct 6", which opens to them.
 * A day is said once, at the start of its first line. Browsers nobody named that were last seen on one day
 * share a line ("11 unnamed browsers") that opens to show them; a named screen, or a lone browser, has its own.
 */
function foldLines(rows, whenOf) {
  const lines = [];
  let day = null;
  let group = null;
  for (const row of rows) {
    const rowDay = seenDay(whenOf(row));
    const first = rowDay !== day;
    if (first) { day = rowDay; group = null; }
    const heading = first ? rowDay : '';
    if (!isNameless(row)) { lines.push({ id: row.id, day: heading, row }); continue; }
    if (group) { group.rows.push(row); continue; }
    group = { id: `unnamed:${row.id}`, day: heading, rows: [row] };
    lines.push(group);
  }
  return lines.map((line) => (line.rows?.length === 1 ? { id: line.rows[0].id, day: line.day, row: line.rows[0] } : line));
}

const timeOfDay = (iso) => {
  const t = Date.parse(iso ?? '');
  return Number.isFinite(t) ? new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
};

/** How many screens a fold's lines stand for, in words: "76 unnamed browsers", or "12 devices" when some have names. */
function linesLabel(lines) {
  const count = lines.reduce((sum, line) => sum + (line.rows?.length ?? 1), 0);
  const nameless = lines.every((line) => line.rows || isNameless(line.row));
  return nameless ? `${count} unnamed ${count === 1 ? 'browser' : 'browsers'}` : `${count} ${count === 1 ? 'device' : 'devices'}`;
}

function Fold({ testid, label, hint, rows, renderRow, whenOf = lastSignOf }) {
  if (!rows.length) return null;
  const lines = foldLines(rows, whenOf);
  // Shown at once: the screens people named (the first ten) and the newest days of unnamed browsers.
  // The lines after them fold into one more line, "Earlier", which opens in place.
  let named = 0;
  let days = 0;
  const shown = new Set();
  for (const line of lines) {
    const isNamed = Boolean(line.row) && !isNameless(line.row);
    if (isNamed ? named++ < FOLD_ROWS_SHOWN : days++ < FOLD_DAYS_SHOWN) shown.add(line);
  }
  let top = lines.filter((line) => shown.has(line));
  let earlier = lines.filter((line) => !shown.has(line));
  if (earlier.length === 1) { top = lines; earlier = []; } // a line that hides one line is no shorter
  const last = earlier.length ? seenDay(whenOf((earlier[earlier.length - 1].rows ?? [earlier[earlier.length - 1].row]).at(-1))) : '';
  const renderLine = (line) => (line.row ? renderRow(line.row, line.day) : (
    <li key={line.id} className="house-item screens-row screens-row--days">
      <details className="screens-daygroup">
        <summary>
          <span className="screens-day">{line.day}</span>
          <span>{line.rows.length} unnamed browsers</span>
          <IconChevronDown className="screens-chevron" size={16} aria-hidden />
        </summary>
        <ul className="house-list">{line.rows.map((row) => renderRow(row, ''))}</ul>
      </details>
    </li>
  ));
  return (
    <details className="screens-fold" data-testid={testid}>
      <summary>
        <span className="screens-fold-label">{label} ({rows.length})</span>
        {hint && <span className="screens-fold-hint">{hint}</span>}
        <IconChevronDown className="screens-chevron" size={16} aria-hidden />
      </summary>
      <ul className="house-list">
        {top.map(renderLine)}
        {earlier.length > 0 && (
          <li className="house-item screens-row screens-row--days">
            <details className="screens-daygroup" data-testid={`${testid}-earlier`}
              onToggle={(event) => {
                if (event.currentTarget.open) mediaLog.listMoreExpanded({ surface: testid, shown: top.length, hidden: earlier.length });
              }}>
              <summary>
                <span className="screens-day">Earlier</span>
                <span>{linesLabel(earlier)}{last ? `, back to ${last}` : ''}</span>
                <IconChevronDown className="screens-chevron" size={16} aria-hidden />
              </summary>
              <ul className="house-list">{earlier.map(renderLine)}</ul>
            </details>
          </li>
        )}
      </ul>
    </details>
  );
}

const SHAPE_ROWS = 8;
/** The devices people named, before they are known. */
export function DevicesShape() {
  return (
    <div className="screens-group" aria-hidden="true">
      <div className="screens-group-head">
        <Title order={2}>{KIND_GROUP.screen}</Title>
        <span className="screens-col-label">Room</span>
        <span className="screens-col-label">Now</span>
      </div>
      <ul className="house-list">
        {Array.from({ length: SHAPE_ROWS }, (_, i) => (
          <li key={i} className="house-item screens-row">
            <div className="screens-row-toggle">
              <span className="screens-kind"><Skeleton circle height="1.125rem" /></span>
              <span className="house-item-head"><span className="screens-name"><SkeletonText width={i % 2 ? '8em' : '11em'} /></span></span>
              <span className="screens-room" />
              <span className="screens-seen"><SkeletonText width="9em" /></span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

const NO_ANSWER = 'Home did not answer.';

export function ScreenAdminView() {
  const fleet = useFleetContext();
  const { registry } = fleet;
  const admin = useScreenAdmin({ registry });
  const [renaming, setRenaming] = useState(null);
  const [openId, setOpenId] = useState(null);
  const toggle = useCallback((id) => setOpenId(current => (current === id ? null : id)), []);
  const [merging, setMerging] = useState(null); // { screen, into, routines, error }
  const [retiring, setRetiring] = useState(null); // { screen, routines, error, loading }
  const [aliasNames, setAliasNames] = useState({});
  const [restoreErrors, setRestoreErrors] = useState({});
  const { pending: restoring, run: runRestore } = useKeyedSubmission();
  useEffect(() => { houseLog.viewOpened({ view: 'house-devices' }); }, []);

  const list = useEnded(dataOutcome({ data: registry?.known || null, loading: registry?.reading, error: registry?.error }), () => registry?.refresh?.(), { limit: LIST_WAIT_MS });
  const screens = registry?.screens ?? [];
  const notSeen = registry?.notSeenLately ?? [];
  const retired = registry?.retired ?? [];
  const unnamed = registry?.unnamed ?? [];
  const live = [...screens, ...notSeen];
  const nameOf = (id) => registry?.byId?.get?.(id)?.name ?? 'another device';

  const { routinesFor } = admin;
  const retireScreen = retiring?.screen;
  const mergeScreen = merging?.screen;
  const mergeTarget = merging?.into;
  const canRetire = Array.isArray(retiring?.routines);
  const readRetireRoutines = useCallback(async (isCurrent, signal) => {
    if (!retireScreen) return;
    const result = await routinesFor(retireScreen, { signal });
    if (!isCurrent()) return;
    setRetiring(current => current && {
      ...current, routines: result.ok ? (result.routines ?? []) : null, loading: false, error: result.ok ? null : result.error, refused: result.refused === true,
    });
  }, [retireScreen, routinesFor]);
  const retireTimedOut = useCallback(() => setRetiring(current => current && { ...current, loading: false, error: NO_ANSWER }), []);
  const { reload: loadRetireRoutines } = useRefreshableRead(readRetireRoutines, { timeoutMs: READ_WAIT_MS, onTimeout: retireTimedOut });
  useEffect(() => { if (retireScreen) loadRetireRoutines(); }, [retireScreen, loadRetireRoutines]);
  const retryRetireRoutines = () => {
    if (!retiring || retiring.loading || retiring.submitting) return;
    setRetiring(current => current && { ...current, loading: true, error: null });
    loadRetireRoutines();
  };

  const readMergeRoutines = useCallback(async (isCurrent, signal) => {
    if (!mergeScreen || !mergeTarget) return;
    const [a, b] = await Promise.all([routinesFor(mergeScreen, { signal }), routinesFor(mergeTarget, { signal })]);
    if (!isCurrent()) return;
    const failedNames = [!a.ok && mergeScreen.name, !b.ok && mergeTarget.name].filter(Boolean);
    setMerging(current => current && {
      ...current,
      reading: false,
      routines: [...(a.ok ? a.routines : []), ...(b.ok ? b.routines : [])],
      routineWarning: failedNames.length ? `Could not load routines for ${failedNames.join(' and ')}.` : null,
    });
  }, [mergeScreen, mergeTarget, routinesFor]);
  const mergeTimedOut = useCallback(() => setMerging(current => current && { ...current, reading: false, routineWarning: NO_ANSWER }), []);
  const { reload: loadMergeRoutines } = useRefreshableRead(readMergeRoutines, { timeoutMs: READ_WAIT_MS, onTimeout: mergeTimedOut });
  const retryMergeRoutines = () => {
    setMerging(current => current && { ...current, reading: true, routines: [], routineWarning: null });
    loadMergeRoutines();
  };
  useEffect(() => { if (mergeTarget) loadMergeRoutines(); }, [mergeTarget, loadMergeRoutines]);

  const openRetire = screen => setRetiring({ screen, routines: null, loading: true, submitting: false, error: null });
  const confirmRetire = async () => {
    const active = retiring;
    if (!active || !Array.isArray(active.routines) || active.loading || active.submitting) return;
    setRetiring(current => current?.screen.id === active.screen.id ? { ...current, submitting: true, error: null } : current);
    const result = await admin.retire(active.screen);
    if (result.ok) setRetiring(current => current?.screen.id === active.screen.id ? null : current);
    else setRetiring(current => current?.screen.id === active.screen.id
      ? { ...current, submitting: false, error: result.error }
      : current);
  };
  const openMerge = async (screen) => {
    setMerging({ screen, into: null, routines: [], routineWarning: null, submitting: false, error: null });
  };
  const chooseMergeTarget = (intoId) => {
    const into = live.find((s) => s.id === intoId) ?? null;
    setMerging(current => current && { ...current, into, reading: !!into, routines: [], routineWarning: null });
  };
  const confirmMerge = async () => {
    const active = merging;
    if (!active?.into || active.reading || active.submitting) return;
    const { screen, into } = active;
    setMerging(current => current?.screen.id === screen.id ? { ...current, submitting: true, error: null } : current);
    const result = await admin.merge(screen, into);
    if (result.ok) {
      setAliasNames((names) => ({ ...names, [screen.id]: screen.name }));
      setMerging(current => current?.screen.id === screen.id ? null : current);
    } else setMerging(current => current?.screen.id === screen.id
      ? { ...current, submitting: false, error: result.error }
      : current);
  };
  const restoreScreen = (screen) => runRestore(screen.id, async () => {
    setRestoreErrors(current => {
      if (!Object.prototype.hasOwnProperty.call(current, screen.id)) return current;
      const next = { ...current };
      delete next[screen.id];
      return next;
    });
    const result = await admin.restore(screen);
    if (!result.ok) setRestoreErrors(current => ({ ...current, [screen.id]: result.error }));
  });

  if (registry && registry.loaded && !registry.available) {
    return (
      <div className="fleet-view" data-testid="screen-admin-view">
        <Title order={1} mb="md">Rename or remove devices</Title>
        <ErrorState title="The household's list of devices isn't available right now" onRetry={() => registry.refresh?.()} />
      </div>
    );
  }

  const statuses = new Map();
  const statusOf = (screen) => statuses.get(screen.id) ?? statuses.set(screen.id, screenStatus(fleet, screen)).get(screen.id);
  const isOn = (screen) => statusOf(screen).is === 'on';
  const present = byPresence(isOn);
  const item = (screen, day) => (
    <ScreenItem key={screen.id} screen={screen} status={statusOf(screen)} admin={admin} aliasNames={aliasNames} day={day}
      others={live.filter((s) => s.id !== screen.id)} open={openId === screen.id} onToggle={toggle}
      onRename={setRenaming} onMerge={openMerge} onRetire={openRetire} />
  );

  // The screens people named, by where they came from; browsers nobody named wait in their own fold.
  const named = screens.filter((s) => !isNameless(s));
  const nameless = [...screens.filter(isNameless), ...unnamed].sort(present);
  const groups = KIND_ORDER
    .map((kind) => ({
      kind,
      rows: named.filter((s) => (KIND_GROUP[s.kind] ? s.kind : 'other') === kind).sort(present),
    }))
    .filter((group) => group.rows.length);
  const online = named.filter(isOn).length;
  const silent = [...notSeen].sort(present);
  const gone = [...retired].sort((a, b) => time(b.retiredAt) - time(a.retiredAt));

  return (
    <div className="fleet-view screens-view" data-testid="screen-admin-view">
      <header className="screens-head">
        <div className="screens-title">
          <Title order={1}>Rename or remove devices</Title>
          {registry && !registry.known && registry.available && <p className="screens-count">{list.outcome === 'loading' ? <SkeletonText width="16em" /> : '\u00a0'}</p>}
          {registry?.known && (
            <p className="screens-count" data-testid="screen-admin-count">
              {named.length} {named.length === 1 ? 'device' : 'devices'}, {online} on now.<span className="screens-count-hint"> Pick one to rename, merge or remove it.</span>
            </p>
          )}
        </div>
      </header>
      <div className="screens-cols">
        <div className="screens-main" data-testid="screen-admin-list">
          <ReadSlot componentId="ScreenAdminView" regionId="Devices" name="the list of devices" error={registry?.error} placeholder={DevicesShape} outcome={list.outcome}
            onRetry={list.retry} refreshFailed={!!registry?.error} data-testid={registry?.error ? 'screen-admin-error' : undefined}>
          {groups.map(({ kind, rows }) => (
            <section key={kind} className="screens-group" aria-labelledby={`screen-admin-group-${kind}`}>
              <div className="screens-group-head">
                <Title order={2} id={`screen-admin-group-${kind}`}>{KIND_GROUP[kind]} <span className="screens-group-count">{rows.length}</span></Title>
                <span className="screens-col-label">Room</span>
                <span className="screens-col-label">Now</span>
              </div>
              <ul className="house-list">{rows.map((screen) => item(screen))}</ul>
            </section>
          ))}
          </ReadSlot>
        </div>
        <div className="screens-side">
          <AddScreenForm admin={admin} />
          <RoomNeighboursSection screens={live} adjacency={registry?.roomAdjacency ?? {}}
            savePending={registry?.roomSavePending} admin={admin} />
          <div className="screens-folds">
            <Fold testid="screen-admin-unnamed" label="Unnamed browsers" hint="never given a name" rows={nameless} renderRow={item} />
            <Fold testid="screen-admin-not-seen" label="Not seen lately" hint="silent for more than 30 days" rows={silent} renderRow={item} />
            <Fold testid="screen-admin-retired" label="Removed" rows={gone} whenOf={retiredAtOf} renderRow={(screen, day) => (
              <li key={screen.id} className="house-item screens-row screens-row--retired" data-testid={`screen-admin-retired-${screen.id}`}>
                <div className="screens-retired-line">
                  <span className="screens-day">{day}</span>
                  <span className="screens-name">{screen.name}</span>
                  {screen.retiredAt && <span className="screens-seen">Removed {timeOfDay(screen.retiredAt)}</span>}
                  <Button size="compact-sm" variant="subtle" color="gray" className="house-action" data-testid={`screen-admin-restore-${screen.id}`}
                    disabled={restoring.has(screen.id)} onClick={() => restoreScreen(screen)}>
                    Restore
                  </Button>
                </div>
                {restoreErrors[screen.id] && <Text size="xs" className="house-tone--failed" role="alert">{restoreErrors[screen.id]}</Text>}
              </li>
            )} />
          </div>
        </div>
      </div>

      <RenameScreenDialog
        open={!!renaming}
        onClose={() => setRenaming(null)}
        title={renaming ? `Name and room: ${renaming.name}` : ''}
        initialName={renaming?.name ?? ''}
        initialRoom={renaming?.room ?? ''}
        onSubmit={input => {
          const current = registry?.byId?.get(renaming.id);
          return admin.nameScreen(current?.id === renaming.id ? current : renaming, input);
        }}
        nameOf={nameOf}
        saveLabel="Save"
        nameLabel="Name"
        testid="screen-admin-rename"
      />

      <ConfirmModal
        opened={!!retiring}
        title={retiring ? `Remove ${retiring.screen.name}?` : ''}
        message="It leaves the list of devices and its name becomes free. You can restore it later."
        confirmLabel={retiring?.loading ? 'Checking routines…' : 'Remove'}
        loading={Boolean(retiring?.submitting)}
        confirmDisabled={!canRetire || retiring?.loading || retiring?.submitting}
        onConfirm={() => { if (canRetire && !retiring?.loading && !retiring?.submitting) confirmRetire(); }}
        onClose={() => setRetiring(null)}
      >
        {retiring?.loading && <div className="house-section" aria-hidden="true"><Text component="div" size="sm"><SkeletonText width="14em" /></Text></div>}
        {retiring && !retiring.loading && retiring.routines && (
          <div data-testid="screen-admin-retire-routines" className="house-section">
            {retiring.routines.length ? (
              <>
                <Text size="sm" fw={600}>These routines point at it and will stop working:</Text>
                <List size="sm">{retiring.routines.map((r) => <List.Item key={r.id}>{r.name}</List.Item>)}</List>
              </>
            ) : <Text size="sm">No routines point at it.</Text>}
          </div>
        )}
        {retiring?.error && (
          <Group gap="xs" mb="sm">
            <Text size="sm" className="house-tone--failed" role="alert">{retiring.error}</Text>
            {!retiring.refused && <Button size="xs" variant="light" loading={retiring.loading} disabled={retiring.loading || retiring.submitting} onClick={retryRetireRoutines}>
              Retry routines
            </Button>}
          </Group>
        )}
      </ConfirmModal>

      <ConfirmModal
        opened={!!merging}
        title={merging ? `Merge ${merging.screen.name}` : ''}
        message="Merge a duplicate into its earlier self: its plays, spots and routines follow, and you can unmerge it afterwards."
        confirmLabel={merging?.reading ? 'Checking routines…' : 'Merge'}
        confirmDisabled={!merging?.into || merging?.reading || merging?.submitting}
        loading={Boolean(merging?.submitting)}
        onConfirm={confirmMerge}
        onClose={() => setMerging(null)}
      >
        {merging && (
          <Stack gap="xs" mb="md" data-testid="screen-admin-merge-dialog">
            <Radio.Group
              label="Into its earlier self"
              value={merging.into?.id ?? null}
              onChange={chooseMergeTarget}
              data-testid="screen-admin-merge-into"
            >
              <Stack gap={4} mt={4} className="house-merge-targets">
                {live.filter((s) => s.id !== merging.screen.id).map((s) => (
                  <Radio key={s.id} value={s.id} label={s.room ? `${s.name} · ${s.room}` : s.name}
                    data-testid={`screen-admin-merge-target-${s.id}`} className="house-merge-target" disabled={merging.submitting} />
                ))}
              </Stack>
            </Radio.Group>
            {merging.reading && <Text component="div" size="sm" aria-hidden="true"><SkeletonText width="14em" /></Text>}
            {merging.routines.length > 0 && (
              <div data-testid="screen-admin-merge-routines">
                <Text size="sm" fw={600}>Routines on these devices:</Text>
                <List size="sm">{merging.routines.map((r) => <List.Item key={r.id}>{r.name}</List.Item>)}</List>
              </div>
            )}
            {merging.routineWarning && (
              <Group gap="xs">
                <Text size="sm" className="house-tone--failed" role="alert">{merging.routineWarning}</Text>
                <Button size="xs" variant="light" disabled={merging.submitting} onClick={retryMergeRoutines}>Retry routines</Button>
              </Group>
            )}
            {merging.error && <Text size="sm" className="house-tone--failed" role="alert">{merging.error}</Text>}
          </Stack>
        )}
      </ConfirmModal>
    </div>
  );
}

export default ScreenAdminView;
