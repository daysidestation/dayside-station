// useDateChanges.jsx — a date's own changes (something on one date only, an
// item hidden on one date, the date's own start time), sent as series
// commands once the household reads its open dates from the series files.
// They are rare and small, so each is sent at once (no outbox): the table is
// read again when the server answers, and the toast offers Undo.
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

/** The series aggregate a date's change is addressed to. */
export function dateAggregate(seriesId, date) {
  return `${seriesId}/${date}`;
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
 * { addOneOff, setStartTime, hide, remove, undo } for one series, or null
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
    const send = async (date, command, change) => {
      const opId = newDateOpId();
      const commands = [{ aggregate: dateAggregate(seriesId, date), ...command }];
      const said = { ...change, type: command.type, date };
      try {
        await client.dateCommands(seriesId, { op_id: opId, commands });
      } catch (error) {
        refused(said, error);
        return;
      }
      log?.info?.('agenda.date_change.sent', { seriesId, opId, type: command.type, date });
      const id = `agenda-date-${opId}`;
      const onUndo = () => {
        notifications.hide(id);
        undo(opId);
      };
      notifications.show({ id, message: toastBody(describeChange(said, wordsRef.current), onUndo), autoClose: UNDO_TOAST_MS });
      readRef.current?.();
    };
    return {
      addOneOff: (date, item) => send(date, { type: 'addItem', item }, { title: item.title }),
      remove: ({ date, itemId, title }) => send(date, { type: 'removeItem', itemId }, { title }),
      hide: ({ date, itemId, row }, hidden) => send(date, { type: 'hide', itemId, hidden }, { row, hidden }),
      setStartTime: (date, value) => send(date, { type: 'setDisplayStart', value }, { value }),
      undo,
    };
  }, [enabled, client, seriesId, log]);
}
