import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { TableShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
// AgendaTable.jsx — the planner: the shared list table with one Input column
// per meeting date. It loads the series' table, maps it to the list table's
// rows and columns, turns the table's edits into commands for the outbox, and
// shows the edits at once. Its only markup of its own is the header line.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { ActionIcon, Alert, Button, Group, Menu, Stack, Text, UnstyledButton } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMediaQuery } from '@mantine/hooks';
import {
  IconArrowsSort, IconCalendarEvent, IconCalendarMinus, IconCalendarPlus, IconCalendarRepeat, IconDotsVertical, IconEye, IconEyeOff, IconHistory, IconPhoto,
} from '@tabler/icons-react';
import { ListDraftEditor, fetchContentMetadata } from '../../../../../__capabilities/content-catalog/browser/list-editor.jsx';
import { ActionMenu } from '../../../../../frontend/src/lib/ui/ActionMenu.jsx';
import { getChildLogger } from '../../../../../frontend/src/lib/logging/singleton.js';
import { agendaClient } from './agendaClient.js';
import { useSeriesBreadcrumb } from './agendaBreadcrumbs.js';
import { useProgramOutbox } from './useProgramOutbox.js';
import { toSeriesEdits } from './seriesEdits.js';
import {
  FLAG_TEXT, applyOptimistic, beforeOf, formatMeetingLabel, placementChoices, toCommands, toListAndColumns,
} from './tableModel.js';
import { describeChange, describeRefusal } from './commandWords.js';
import { addDays } from '../../portable/occurrences.mjs';
import ChangesModal from './ChangesModal.jsx';
import DateColumnHeader from './DateColumnHeader.jsx';
import MeetingDayModal from './MeetingDayModal.jsx';
import { SeriesAvatar, SeriesPictureModal } from './SeriesPicture.jsx';
import { useRowSettings } from './useRowSettings.jsx';
import { dateOfKey, useDateChanges } from './useDateChanges.jsx';
import { AddMeetingModal, PlaceModal } from './DateOwnModals.jsx';
import { usePeopleDirectory } from './usePeopleDirectory.js';
import { personName, unusualPeople } from './whosHere.js';
import WhosHereModal from './WhosHereModal.jsx';

const REFRESH_MS = 30_000;
const UNDO_TOAST_MS = 10_000;
const TYPED_FIELDS = new Set(['title', 'label']);
// The list table shows one date column below this width (ListDraftEditor).
const NARROW_QUERY = '(max-width: 700px)';

let plannerLog;
function logger() {
  if (!plannerLog) {
    plannerLog = getChildLogger({ app: 'admin', sessionLog: true }).child({ component: 'AgendaTable' });
  }
  return plannerLog;
}

function timeOf(at) {
  return new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** "Not saved: Changed Story tonight. That date has already been held." (and N more) */
function refusalText(refused, words) {
  const [first] = refused;
  const named = `Not saved: ${describeChange(first.command, words)}. ${describeRefusal(first.code)}`;
  if (refused.length === 1) {
    return named;
  }
  return `${named} And ${refused.length - 1} more.`;
}

function waitingText(state) {
  if (state.signIn) {
    return 'Sign in again to save';
  }
  return `${plural(state.pending, 'change')} waiting`;
}

function savedText(state) {
  if (state.status === 'saving') {
    return 'Saving…';
  }
  return state.savedAt ? `Saved ${timeOf(state.savedAt)}` : 'Saved';
}

function LocalCopyNote({ state }) {
  if (!state.noLocalCopy) {
    return null;
  }
  return <Text size="xs" c="yellow">Not saved on this device</Text>;
}

function QueueState({ state, onRetry, hideSaved }) {
  if (state.status === 'waiting') {
    return (
      <>
        <Text size="sm" c="dimmed" role="status" data-testid="queue-state">{waitingText(state)}</Text>
        <Button size="compact-xs" variant="subtle" onClick={onRetry}>Retry</Button>
      </>
    );
  }
  if (hideSaved && state.status !== 'saving') {
    return null;
  }
  return <Text size="sm" c="dimmed" role="status" data-testid="queue-state">{savedText(state)}</Text>;
}

/**
 * The header's save state: "Saved 13:25", "Saving…", "2 changes waiting" or
 * "Sign in again to save" with Retry. A refused change not yet dismissed is
 * named first, with Dismiss, and the header never says "Saved" beside it.
 */
export function SaveState({ state, words, onRetry, onDismiss }) {
  if (!state) {
    return null;
  }
  const refusal = state.refused?.length ? refusalText(state.refused, words) : null;
  return (
    <Group gap={4} wrap="nowrap" data-testid="save-state">
      {refusal && (
        <>
          <Text size="sm" c="red" role="status">{refusal}</Text>
          <Button size="compact-xs" variant="subtle" onClick={onDismiss}>Dismiss</Button>
        </>
      )}
      <QueueState state={state} onRetry={onRetry} hideSaved={Boolean(refusal)} />
      <LocalCopyNote state={state} />
    </Group>
  );
}

/** With ?date=, the table starts two meetings before that date so it is in view. */
function tableStart(date) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date || '')) {
    return undefined;
  }
  return addDays(date, -14);
}

function isTyped(command) {
  if (command.type !== 'update-row') {
    return false;
  }
  return Object.keys(command.changes).every((key) => TYPED_FIELDS.has(key));
}

function undoMessage(text, onUndo) {
  return (
    <Group gap="xs" justify="space-between" wrap="nowrap">
      <Text size="sm">{text}</Text>
      <Button size="compact-xs" variant="subtle" onClick={onUndo}>Undo</Button>
    </Group>
  );
}

/** Words for the table's commands: row titles, meeting dates and people's names. */
function useWords(table, directory) {
  return useMemo(() => {
    if (!table) {
      return null;
    }
    const current = table.current;
    return {
      seriesTitle: table.series.title,
      rowTitle: (rowId) => table.program.rows[rowId]?.label || table.program.rows[rowId]?.title || 'An item',
      dateLabel: (date) => formatMeetingLabel(date, { tonight: date === current.date && Boolean(current.isToday) }),
      personName: (person) => personName(directory, person),
    };
  }, [table, directory]);
}

/**
 * Pending edits shown over the last table read. An entry leaves once a read
 * that started after the server acknowledged it has come back.
 */
function useOverlay() {
  const [entries, setEntries] = useState([]);
  const sequence = useRef(0);
  const add = useCallback((commands) => {
    const added = commands.map((command) => ({ command, ackedAt: null }));
    setEntries((previous) => [...previous, ...added]);
  }, []);
  const acknowledge = useCallback((opIds, rejectedIds) => {
    sequence.current += 1;
    const at = sequence.current;
    setEntries((previous) => previous
      .filter((entry) => !rejectedIds.has(entry.command.op_id))
      .map((entry) => (opIds.has(entry.command.op_id) ? { ...entry, ackedAt: at } : entry)));
  }, []);
  const readStarted = useCallback(() => sequence.current, []);
  const readDone = useCallback((startedAt) => {
    setEntries((previous) => {
      const kept = previous.filter((entry) => entry.ackedAt === null || entry.ackedAt > startedAt);
      return kept.length === previous.length ? previous : kept;
    });
  }, []);
  const commands = useMemo(() => entries.map((entry) => entry.command), [entries]);
  // One object per change of the pending commands, so callers can depend on it.
  return useMemo(
    () => ({ commands, add, acknowledge, readStarted, readDone }),
    [commands, add, acknowledge, readStarted, readDone],
  );
}

/** Keeps, per change, what it replaced in the table as shown, applying them in order. */
function rememberReplaced(replaced, table, commands) {
  if (!table) {
    return;
  }
  let shown = table;
  for (const command of commands) {
    const before = beforeOf(shown, command);
    if (before) {
      replaced.set(command.op_id, before);
      shown = applyOptimistic(shown, [command]);
    }
  }
}

/** A value the catalog cannot resolve is marked as the server marks gone content. */
const UNRESOLVED_MARK = Object.freeze({ key: 'cannot_play', text: FLAG_TEXT.cannot_play });

function undoToastId(opId) {
  return `agenda-undo-${opId}`;
}

/**
 * A date's own cell menu ([{key, label, icon, onClick}]) for a cell's `dateOwn`.
 * Each onClick goes through `actions` (a ref), so a cell that keeps an old
 * menu (cells re-render by content) still reaches the current handlers.
 */
function dateOwnMenu(dateOwn, actions) {
  const place = { key: 'place', label: 'Place on this date…', icon: IconArrowsSort, onClick: () => actions.current?.placing(dateOwn) };
  if (dateOwn.kind === 'oneOff') {
    return [{ key: 'remove', label: 'Remove from this date', icon: IconCalendarMinus, onClick: () => actions.current?.remove(dateOwn) }, place];
  }
  if (dateOwn.kind === 'hidden') {
    return [{ key: 'show', label: 'Show on this date', icon: IconEye, onClick: () => actions.current?.hide(dateOwn, false) }];
  }
  return [{ key: 'hide', label: 'Hide on this date', icon: IconEyeOff, onClick: () => actions.current?.hide(dateOwn, true) }, place];
}

/**
 * The date being planned: the one date shown on a phone (a bonus meeting's
 * column names its date), else the focused or current date.
 */
function plannedDateOf(table, shownDates, focusDate) {
  if (shownDates.length === 1) {
    return dateOfKey(shownDates[0]);
  }
  return focusDate || table.current.date;
}

/** The first day a meeting can be added on: today, or the current meeting's day if the clock says later. */
function firstAddableDay(table) {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const current = table.current.heldOn || table.current.date;
  return current < today ? current : today;
}

export default function AgendaTable({
  client = agendaClient, seriesId: seriesIdProp, storage, log = logger(), editors = {}, initialTable = null,
}) {
  const params = useParams();
  const seriesId = seriesIdProp || params.seriesId;
  const [searchParams] = useSearchParams();
  const from = tableStart(searchParams.get('date'));
  const [serverTable, setServerTable] = useState(initialTable);
  const [loadError, setLoadError] = useState('');
  const [focusDate] = useState(() => searchParams.get('date'));
  const [shownDates, setShownDates] = useState([]);
  const [changesDate, setChangesDate] = useState(null);
  const [whosHereDate, setWhosHereDate] = useState(null);
  const [meetingDayOpen, setMeetingDayOpen] = useState(false);
  const [pictureOpen, setPictureOpen] = useState(false);
  const [addingMeeting, setAddingMeeting] = useState(false);
  const overlay = useOverlay();
  const revision = useRef(null);
  // The layout in use, for logs: the phone's one date ("narrow") or the dates that fit ("wide").
  const narrow = useMediaQuery(NARROW_QUERY, false, { getInitialValueInEffect: false });
  const surface = useRef('wide');
  surface.current = narrow ? 'narrow' : 'wide';
  const context = useCallback(() => ({ programRevision: revision.current, surface: surface.current }), []);
  const { outbox, state } = useProgramOutbox({ seriesId, client, storage, log, context });

  useSeriesBreadcrumb(seriesId, serverTable?.series?.title);

  const { readStarted, readDone } = overlay;
  // Reads are numbered: an answer older than one already applied, or for an
  // older revision, is dropped, so a slow poll never puts old values back.
  const reads = useRef({ started: 0, applied: 0 });
  const read = useCallback(async () => {
    reads.current.started += 1;
    const number = reads.current.started;
    const startedAt = readStarted();
    try {
      const { document } = await client.table(seriesId, { from });
      const stale = number < reads.current.applied || document.revision < revision.current;
      if (stale) {
        return;
      }
      reads.current.applied = number;
      revision.current = document.revision;
      setServerTable(document);
      setLoadError('');
      readDone(startedAt);
    } catch {
      setLoadError('Could not load the list');
    }
  }, [client, seriesId, readStarted, readDone, from]);

  useEffect(() => {
    if (!initialTable) {
      read();
    }
  }, [read]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        read();
      }
    };
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        read();
      }
    }, REFRESH_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [read]);

  const table = useMemo(() => {
    if (!serverTable) {
      return null;
    }
    return applyOptimistic(serverTable, overlay.commands);
  }, [serverTable, overlay.commands]);
  const tableRef = useRef(table);
  tableRef.current = table;
  // Edits on the series that sent nothing (they changed nothing): their undo sends nothing either.
  const sentNothing = useRef(new Set());
  const directory = usePeopleDirectory(client);
  const words = useWords(table, directory.people);
  const wordsRef = useRef(words);
  wordsRef.current = words;

  // What each change replaced, so its Undo shows at once (kept for this visit).
  const replacedBy = useRef(new Map());
  // The Undo toast each change is part of.
  const toastOf = useRef(new Map());
  const undo = useCallback((opId) => {
    if (!outbox) {
      return;
    }
    const restore = replacedBy.current.get(opId);
    // On the series (Phase 10) an edit is an op of the series journal, undone there.
    const onSeries = tableRef.current?.planner === 'series';
    // An edit that sent nothing (it changed nothing) is undone without asking the server.
    const nothing = onSeries && sentNothing.current.has(opId);
    const command = outbox.enqueue({ type: 'undo', undoes: opId, ...(restore ? { restore } : {}), ...(onSeries ? { onSeries } : {}), ...(nothing ? { nothing } : {}) });
    overlay.add([command]);
  }, [outbox, overlay]);

  // Restored edits show at once, with a notice and one Undo for all of them.
  useEffect(() => {
    if (!outbox) {
      return;
    }
    const pending = outbox.pendingCommands();
    log.info?.('agenda.editor.opened', { seriesId, outbox: pending.length, surface: surface.current });
    const restored = outbox.getState().restored;
    if (!restored) {
      return;
    }
    overlay.add(pending);
    const text = `Restored ${plural(restored.count, 'change')} from ${timeOf(restored.oldestAt)}`;
    const undoAll = () => {
      notifications.hide('agenda-restored');
      [...pending].reverse().forEach((command) => undo(command.op_id));
    };
    notifications.show({ id: 'agenda-restored', message: undoMessage(text, undoAll), autoClose: UNDO_TOAST_MS });
  }, [outbox]); // eslint-disable-line react-hooks/exhaustive-deps

  // After each answer: drop refused edits, tell of replaced values, read again.
  useEffect(() => {
    if (!outbox) {
      return undefined;
    }
    return outbox.onResult((result) => {
      // Refused changes and the undos dropped with them leave the shown table.
      const rejectedIds = new Set([...result.rejected.map((entry) => entry.op_id), ...(result.dropped || [])]);
      overlay.acknowledge(new Set(result.applied || []), rejectedIds);
      // A refused change was never saved: its Undo goes (the header names it).
      for (const opId of rejectedIds) {
        notifications.hide(toastOf.current.get(opId) || undoToastId(opId));
      }
      if (Number.isInteger(result.revision)) {
        revision.current = result.revision;
      }
      for (const replaced of result.overwrote || []) {
        if (presenceRecords(replaced)) {
          showPersonChanged(replaced, wordsRef.current);
        } else {
          showReplaced(replaced, undo);
        }
      }
      read();
    });
  }, [outbox, overlay, read, undo]);

  const send = useCallback((commands) => {
    if (!outbox) {
      return;
    }
    // On the series each edit is queued with the series commands it makes, worked out now (seriesEdits.js).
    const shown = tableRef.current;
    const edits = shown?.planner === 'series' ? toSeriesEdits(shown, commands, { editors }) : commands;
    for (const edit of edits) {
      if (Array.isArray(edit.series) && !edit.series.length) sentNothing.current.add(edit.op_id);
    }
    const queued = edits.map((command) => outbox.enqueue(command, { typed: isTyped(command) }));
    if (!queued.length) {
      return;
    }
    rememberReplaced(replacedBy.current, tableRef.current, queued);
    overlay.add(queued);
    const last = queued[queued.length - 1];
    const text = describeChange(last, wordsRef.current);
    const id = undoToastId(last.op_id);
    for (const command of queued) {
      toastOf.current.set(command.op_id, id);
    }
    const onUndo = () => {
      notifications.hide(id);
      queued.slice().reverse().forEach((command) => undo(command.op_id));
    };
    notifications.show({ id, message: undoMessage(text, onUndo), autoClose: UNDO_TOAST_MS });
  }, [outbox, overlay, undo, editors]);

  const onEdit = useCallback((edit) => {
    if (!table) {
      return;
    }
    const currentDate = table.current.date;
    const planned = plannedDateOf(table, shownDates, focusDate);
    send(toCommands(edit, { table, currentDate, focusDate: planned }));
  }, [table, focusDate, shownDates, send]);

  const sendOne = useCallback((command) => send([command]), [send]);
  const onRowChange = useCallback((rowId, changes) => {
    send([{ type: 'update-row', row: rowId, changes }]);
  }, [send]);
  const { indicatorsFor, paramSectionsFor } = useRowSettings({
    client,
    seriesId,
    program: table?.program,
    directory: directory.people,
    editors,
    onRowChange,
    plannedDate: table ? plannedDateOf(table, shownDates, focusDate) : null,
    onCommands: send,
  });

  const model = useMemo(() => (table ? toListAndColumns(table) : null), [table]);
  // A date's own changes, only while the household reads its open dates from the series files.
  const dateChanges = useDateChanges({
    client, seriesId, enabled: Boolean(table?.dateChanges), words, read, log,
  });
  // `placing` opens the place dialog for a cell's item (the menu reaches it through the ref).
  const [placing, setPlacing] = useState(null);
  const dateChangesRef = useRef(dateChanges);
  dateChangesRef.current = dateChanges && { ...dateChanges, placing: setPlacing };
  const modelCellFor = model?.cellFor;
  const cellFor = useCallback((item, column) => {
    const cell = modelCellFor(item, column);
    if (!cell.dateOwn) {
      return cell;
    }
    const { dateOwn, ...shown } = cell;
    if (!dateChangesRef.current) {
      return shown;
    }
    return { ...shown, ...(shown.note ? { noteIcon: IconEyeOff } : {}), menu: dateOwnMenu(dateOwn, dateChangesRef) };
  }, [modelCellFor]);
  // On a phone the cell has no ⋮ of its own (no room for a finger-sized one):
  // the row's ⋮ carries the date's own actions for the one date shown.
  const shownOnPhone = narrow && shownDates.length === 1 ? shownDates[0] : null;
  const rowActionsFor = useCallback((item) => {
    if (item.locked) {
      // An item one date alone has: its only change here is taking it off that date.
      const cell = model.columns.map((column) => modelCellFor(item, column)).find((entry) => entry.dateOwn);
      return cell ? dateOwnMenu(cell.dateOwn, dateChangesRef) : [];
    }
    const actions = [{
      key: 'this-week-only',
      label: 'This week only',
      icon: IconCalendarEvent,
      onClick: () => onEdit({ type: 'row-this-week-only', itemUid: item.uid }),
    }];
    const column = shownOnPhone && dateChanges ? model.columns.find((entry) => entry.key === shownOnPhone) : null;
    const dateOwn = column ? modelCellFor(item, column).dateOwn : null;
    return dateOwn ? [...dateOwnMenu(dateOwn, dateChangesRef), ...actions] : actions;
  }, [onEdit, model, modelCellFor, shownOnPhone, dateChanges]);
  const seriesTitle = table?.series.title;
  const shownDate = focusDate || table?.current.date;

  const program = table?.program;
  const renderColumnHeader = useCallback((column, step) => {
    return (
      <DateColumnHeader
        column={column}
        seriesTitle={seriesTitle}
        narrow={narrow}
        step={step}
        unusual={unusualPeople(program, directory.people, column.date || column.key)}
        onCommand={sendOne}
        onShowChanges={setChangesDate}
        onWhosHere={setWhosHereDate}
        dateChanges={dateChanges}
      />
    );
  }, [narrow, seriesTitle, sendOne, program, directory.people, dateChanges]);

  if (!table) {
    if (loadError) {
      return <Alert color="red" variant="light">{loadError}</Alert>;
    }
    return <DataSlot componentId="AgendaTable" regionId="content" name="agenda" outcome="loading"
      placeholder={AgendaTableShape} role="status" aria-label="Loading agenda" />;
  }

  const currentDate = table.current.date;
  const changesLabel = table.current.isToday ? 'Changes tonight' : 'Changes this week';
  return (
    <Stack gap="sm" className="agenda-table">
      {editors?.dated?.Picker && <editors.dated.Picker table={table} people={directory.people} dateChanges={dateChanges} params={searchParams}/>}
      <Group justify="space-between" wrap="nowrap" gap="sm">
        {/* The Lists table's section-header type, not the admin's display face. */}
        <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
          <UnstyledButton aria-label="Picture" onClick={() => setPictureOpen(true)} style={{ display: 'flex' }}>
            <SeriesAvatar image={table.series.image} title={table.series.title} size={28} />
          </UnstyledButton>
          <Text component="h2" size="md" fw={600} m={0} truncate>{table.series.title}</Text>
        </Group>
        <Group gap="xs" wrap="nowrap">
          <SaveState
            state={state}
            words={words}
            onRetry={() => outbox?.retry()}
            onDismiss={() => outbox?.dismiss()}
          />
          <ActionMenu position="bottom-end" trigger={(
            <ActionIcon variant="subtle" size="sm" aria-label="More">
              <IconDotsVertical size={14} />
            </ActionIcon>
          )}>
            <Menu.Item leftSection={<IconHistory size={14} />} onClick={() => setChangesDate(currentDate)}>
              {changesLabel}
            </Menu.Item>
            {table.bonusMeetings && dateChanges && (
              <Menu.Item leftSection={<IconCalendarPlus size={14} />} onClick={() => setAddingMeeting(true)}>
                Add a meeting…
              </Menu.Item>
            )}
            <Menu.Item leftSection={<IconCalendarRepeat size={14} />} onClick={() => setMeetingDayOpen(true)}>
              Meeting day…
            </Menu.Item>
            <Menu.Item leftSection={<IconPhoto size={14} />} onClick={() => setPictureOpen(true)}>
              Picture…
            </Menu.Item>
          </ActionMenu>
        </Group>
      </Group>
      <ListDraftEditor
        list={model.list}
        columns={model.columns}
        cellFor={cellFor}
        focusColumn={shownDate}
        renderColumnHeader={renderColumnHeader}
        onShownDates={setShownDates}
        rowActionsFor={rowActionsFor}
        unresolvedMark={UNRESOLVED_MARK}
        onEdit={onEdit}
        sectionEdits={false}
        inlineAdd
        indicatorsFor={indicatorsFor}
        paramSectionsFor={paramSectionsFor}
      />
      {whosHereDate && (
        <WhosHereModal
          date={whosHereDate}
          dateLabel={words.dateLabel(whosHereDate)}
          program={table.program}
          directory={directory.people}
          onCommands={send}
          createGuest={directory.createGuest}
          onClose={() => setWhosHereDate(null)}
        />
      )}
      <ChangesModal
        opened={Boolean(changesDate)}
        date={changesDate}
        client={client}
        seriesId={seriesId}
        words={words}
        onRestore={undo}
        onRestoreDateChange={dateChanges?.undo}
        onClose={() => setChangesDate(null)}
      />
      {placing && dateChanges && (() => {
        const { choices, current } = placementChoices(table, placing.date, placing.itemId);
        const column = model.columns.find((entry) => entry.key === placing.date);
        return (
          <PlaceModal
            opened
            label={column?.label ?? placing.date}
            title={placing.title || table.program.rows[placing.row]?.title || 'this item'}
            choices={choices}
            current={current}
            onClose={() => setPlacing(null)}
            onPlace={(placement) => dateChanges.place(placing, placement)}
          />
        );
      })()}
      {addingMeeting && (
        <AddMeetingModal
          opened
          today={firstAddableDay(table)}
          onClose={() => setAddingMeeting(false)}
          onAdd={(date, basis) => dateChanges?.addMeeting(date, basis)}
        />
      )}
      <SeriesPictureModal
        opened={pictureOpen}
        client={client}
        seriesId={seriesId}
        series={table.series}
        onSeries={table.planner === 'series'}
        onSaved={read}
        onClose={() => setPictureOpen(false)}
      />
      <MeetingDayModal
        opened={meetingDayOpen}
        table={serverTable}
        client={client}
        seriesId={seriesId}
        onSaved={read}
        pendingChanges={(state?.pending ?? 0) > 0 || state?.status === 'saving'}
        onClose={() => setMeetingDayOpen(false)}
      />
    </Stack>
  );
}

/** The people an undo found changed since ({person, date, list, member} records), or null for anything else. */
function presenceRecords(replaced) {
  const records = Array.isArray(replaced.value) ? replaced.value : [];
  const people = records.filter((record) => record?.person && record.list);
  return people.length ? people : null;
}

/** "Person One was changed again since": an undo of who's here that met a later change to that person. */
function showPersonChanged(replaced, words) {
  const [record] = presenceRecords(replaced);
  const name = words?.personName?.(record.person) || 'Someone';
  notifications.show({
    id: `agenda-person-changed-${replaced.op_id}`,
    message: `${name} was changed again since`,
    autoClose: UNDO_TOAST_MS,
  });
}

/** "Replaced 'Song 19' set on another device · Undo". */
async function showReplaced(replaced, undo) {
  let title = 'a value';
  try {
    const info = await fetchContentMetadata(replaced.value);
    if (info?.title && !info.unresolved) {
      title = `'${info.title}'`;
    }
  } catch {
    // The toast still says what happened.
  }
  const id = `agenda-replaced-${replaced.op_id}`;
  const onUndo = () => {
    notifications.hide(id);
    undo(replaced.op_id);
  };
  const text = `Replaced ${title} set on another device`;
  notifications.show({ id, message: undoMessage(text, onUndo), autoClose: UNDO_TOAST_MS });
}

function AgendaTableShape() {
  return <TableShape count={5} columns={['15%', '40%', '25%', '20%']} />;
}
