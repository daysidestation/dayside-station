// useDateChanges.jsx — a date's own changes (something on one date only, an
// item hidden on one date, the date's own start time and title), sent as series
// commands once the household reads its open dates from the series files; and
// a bonus meeting added, cancelled and brought back (Phase 9).
// They are rare and small, so each is sent at once (no outbox): the table is
// read again when the server answers, and the toast offers Undo.
import { OccurrenceId } from '../../portable/OccurrenceId.mjs';
import React, { useMemo, useRef } from 'react';
import { Button, Group, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { describeChange, describeRefusal } from './commandWords.js';

const UNDO_TOAST_MS = 10_000;

let opCounter = 0;

/** A fresh op id: letters, digits and dashes, as the series routes accept. */
export function newDateOpId() {
  opCounter += 1;
  const random = globalThis.crypto?.randomUUID?.().slice(0, 8) || String(Date.now());
  return `date-${random}-${opCounter}`;
}

/**
 * The series aggregate a date's change is addressed to: a column's key, the
 * meeting date, or a bonus meeting's own id (`<series>/<date>[-<n>]`).
 */
export function dateAggregate(seriesId, key) {
  if (String(key).includes('/')) return key;
  try { return OccurrenceId.of(seriesId, String(key)).toString(); } catch { return String(key); }
}

/** The meeting date a column key names (a bonus meeting's key is its id). */
export function dateOfKey(key) {
  const text = String(key ?? '');
  const slash = text.lastIndexOf('/');
  return slash < 0 ? text : text.slice(slash + 1, slash + 11);
}

function toastBody(text, onUndo) {
  return (
    <Group gap="xs" justify="space-between" wrap="nowrap">
      <Text size="sm">{text}</Text>
      {onUndo && <Button size="compact-xs" variant="subtle" onClick={onUndo}>Undo</Button>}
    </Group>
  );
}

/**
 * { addOneOff, setStartTime, setTitle, hide, remove, place, cancelMeeting,
 * restoreMeeting, addMeeting, undo } for one series, or null
 * when the table does not offer a date's own changes. `words` are the
 * planner's (commandWords); `read()` reads the table again.
 */
export function useDateChanges({ client, seriesId, enabled, words, read, log }) {
  const wordsRef = useRef(words);
  wordsRef.current = words;
  const readRef = useRef(read);
  readRef.current = read;
  return useMemo(() => {
    if (!enabled) {
      return null;
    }
    const refused = (change, error) => {
      const text = `Not saved: ${describeChange(change, wordsRef.current)}. ${describeRefusal(error?.code)}`;
      log?.warn?.('agenda.date_change.refused', { seriesId, type: change.type, code: error?.code ?? null, status: error?.status ?? null });
      notifications.show({ color: 'red', message: text, autoClose: UNDO_TOAST_MS });
    };
    const undo = async (opId) => {
      try {
        await client.undoDateChange(seriesId, opId);
        log?.info?.('agenda.date_change.undone', { seriesId, opId });
      } catch (error) {
        refused({ type: 'restore' }, error);
      }
      readRef.current?.();
    };
    const announce = (opId, said) => {
      const id = `agenda-date-${opId}`;
      const onUndo = () => {
        notifications.hide(id);
        undo(opId);
      };
      notifications.show({ id, message: toastBody(describeChange(said, wordsRef.current), onUndo), autoClose: UNDO_TOAST_MS });
      readRef.current?.();
    };
    // `key`: the column's key, a meeting date or a bonus meeting's id.
    const send = async (key, command, change) => {
      const opId = newDateOpId();
      const commands = [{ aggregate: dateAggregate(seriesId, key), ...command }];
      const said = { ...change, type: command.type, date: dateOfKey(key) };
      try {
        await client.dateCommands(seriesId, { op_id: opId, commands });
      } catch (error) {
        refused(said, error);
        return;
      }
      log?.info?.('agenda.date_change.sent', { seriesId, opId, type: command.type, date: said.date, ...(key !== said.date ? { occurrenceId: key } : {}) });
      announce(opId, said);
    };
    const addMeeting = async (date, basis) => {
      const opId = newDateOpId();
      const said = { type: 'addBonus', date };
      try {
        await client.addMeeting(seriesId, { op_id: opId, date, basis });
      } catch (error) {
        refused(said, error);
        return;
      }
      log?.info?.('agenda.bonus.added', { seriesId, opId, date, basis });
      announce(opId, said);
    };
    return {
      schedule: (key,item,existing)=>send(key,existing?{type:'changeItem',itemId:existing,change:item}:{type:'addItem',item},{title:item.title}),
      addOneOff: (key, item) => send(key, { type: 'addItem', item }, { title: item.title }),
      remove: ({ date, itemId, title }) => send(date, { type: 'removeItem', itemId }, { title }),
      place: ({ date, itemId, row, title }, placement) => send(date, { type: 'place', itemId, placement }, { row, title }),
      hide: ({ date, itemId, row }, hidden) => send(date, { type: 'hide', itemId, hidden }, { row, hidden }),
      setStartTime: (key, value) => send(key, { type: 'setDisplayStart', value }, { value }),
      setTitle: (key, value) => send(key, { type: 'setTitle', value }, { value }),
      cancelMeeting: (key) => send(key, { type: 'skip' }, {}),
      restoreMeeting: (key) => send(key, { type: 'unskip' }, {}),
      addMeeting,
      undo,
    };
  }, [enabled, client, seriesId, log]);
}
