// DateColumnHeader.jsx — the heading of one meeting-date column: the date and
// a ⋮ for the rare changes (no meeting that week, another day, what changed).
// At narrow width it is also the date stepper: ‹ Tonight ›.
import React, { useState } from 'react';
import {
  ActionIcon, Avatar, Button, Group, Menu, Modal, Stack, Text, Tooltip, UnstyledButton,
} from '@mantine/core';
import { DatePicker } from '@mantine/dates';
import '@mantine/dates/styles.css';
import {
  IconCalendarOff, IconCalendarEvent, IconChevronLeft, IconChevronRight, IconDotsVertical, IconHistory,
  IconArrowBackUp, IconUsers, IconCalendarPlus, IconClock,
} from '@tabler/icons-react';
import { ActionMenu } from '../../../../../frontend/src/lib/ui/ActionMenu.jsx';
import { addDays } from '../../portable/occurrences.mjs';
import { formatMeetingLabel } from './tableModel.js';
import { portrait } from './PlayersSection.jsx';
import { startTimeText } from './commandWords.js';
import { AddOneOffModal, StartTimeModal } from './DateOwnModals.jsx';

// A meeting moves only to a day after the one before it and before the one after it.
const MOVE_RANGE_DAYS = 6;
// Portraits shown in a heading for a week whose people differ from usual.
const UNUSUAL_SHOWN = 2;

function toIsoDate(value) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function fromIsoDate(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(year, month - 1, day);
}

/** "Hold on another day…": a calendar limited to the days the meeting may move to. */
function AnotherDayModal({ opened, column, onClose, onMove }) {
  const meetingDay = fromIsoDate(column.key);
  const heldOn = column.heldOn ? fromIsoDate(column.heldOn) : meetingDay;
  const [day, setDay] = useState(heldOn);
  const moved = toIsoDate(day) !== column.key;
  const save = () => {
    const chosen = toIsoDate(day);
    onMove(chosen === column.key ? null : chosen);
    onClose();
  };
  return (
    <Modal opened={opened} onClose={onClose} title={`Hold ${column.label} on another day`} size="auto">
      <Stack gap="sm" align="center">
        <DatePicker
          value={day}
          onChange={(value) => value && setDay(value)}
          defaultDate={meetingDay}
          minDate={fromIsoDate(addDays(column.key, -MOVE_RANGE_DAYS))}
          maxDate={fromIsoDate(addDays(column.key, MOVE_RANGE_DAYS))}
        />
        <Group justify="flex-end" gap="xs" w="100%">
          <Button variant="default" size="xs" onClick={onClose}>Cancel</Button>
          <Button variant="default" size="xs" onClick={save}>
            {moved ? `Hold on ${formatMeetingLabel(toIsoDate(day))}` : 'Keep the usual day'}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** ‹ or ›: at the end of the dates it reads as unavailable but keeps focus. */
function StepArrow({ go, label, children }) {
  return (
    <ActionIcon
      variant="subtle"
      size="sm"
      aria-label={label}
      aria-disabled={go ? undefined : true}
      data-disabled={go ? undefined : true}
      onClick={go || undefined}
    >
      {children}
    </ActionIcon>
  );
}

/** ‹ and › around a heading; each only where the table gives it (the first and last date shown). */
function Stepper({ step, children }) {
  return (
    <Group gap={2} wrap="nowrap" justify="space-between" w="100%">
      {'previous' in step && (
        <StepArrow go={step.previous} label="Earlier date"><IconChevronLeft size={14} /></StepArrow>
      )}
      {children}
      {'next' in step && (
        <StepArrow go={step.next} label="Later date"><IconChevronRight size={14} /></StepArrow>
      )}
    </Group>
  );
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** "1 guest, 1 away": how the week's people differ from usual. */
function unusualWords(unusual) {
  const guests = unusual.filter((person) => !person.standing).length;
  const away = unusual.length - guests;
  const parts = [];
  if (guests) {
    parts.push(plural(guests, 'guest'));
  }
  if (away) {
    parts.push(`${away} away`);
  }
  return parts.join(', ');
}

/**
 * A week whose people differ from usual: up to two portraits (anyone away
 * dimmed), with the full count in the tooltip and label; opens "Who's here…".
 */
function UnusualPeople({ column, unusual, onOpen }) {
  if (!unusual?.length) {
    return null;
  }
  const words = unusualWords(unusual);
  const shown = unusual.slice(0, UNUSUAL_SHOWN);
  return (
    <Tooltip label={words} withArrow>
      <UnstyledButton aria-label={`Who's here on ${column.label}: ${words}`} onClick={onOpen}>
        <Avatar.Group spacing={6}>
          {shown.map((person) => (
            <Avatar
              key={person.key}
              size={18}
              radius="xl"
              src={portrait(person.display.avatar)}
              alt=""
              opacity={person.away ? 0.4 : 1}
            />
          ))}
        </Avatar.Group>
      </UnstyledButton>
    </Tooltip>
  );
}

function ColumnMenu({ column, seriesTitle, onCommand, onShowChanges, onAnotherDay, onWhosHere, onAddOneOff, onStartTime }) {
  const skip = () => onCommand({ type: 'skip-occurrence', date: column.key, skipped: true });
  return (
    <ActionMenu position="bottom-end" trigger={(
      <ActionIcon variant="subtle" size="sm" aria-label={`More for ${column.label}`}>
        <IconDotsVertical size={14} />
      </ActionIcon>
    )}>
      {onWhosHere && (
        <Menu.Item leftSection={<IconUsers size={14} />} onClick={() => onWhosHere(column.key)}>
          Who's here…
        </Menu.Item>
      )}
      <Menu.Item leftSection={<IconCalendarOff size={14} />} onClick={skip}>
        {`No ${seriesTitle} this week`}
      </Menu.Item>
      <Menu.Item leftSection={<IconCalendarEvent size={14} />} onClick={onAnotherDay}>
        Hold on another day…
      </Menu.Item>
      {onAddOneOff && (
        <Menu.Item leftSection={<IconCalendarPlus size={14} />} onClick={onAddOneOff}>
          Add to this date only…
        </Menu.Item>
      )}
      {onStartTime && (
        <Menu.Item leftSection={<IconClock size={14} />} onClick={onStartTime}>
          Start time…
        </Menu.Item>
      )}
      <Menu.Item leftSection={<IconHistory size={14} />} onClick={() => onShowChanges(column.key)}>
        Changes this week
      </Menu.Item>
    </ActionMenu>
  );
}

/** A date with no meeting: a narrow strip whose one control brings it back. */
function SkippedHeading({ column, seriesTitle, narrow, onRestore }) {
  const text = `No ${seriesTitle} on ${column.label}`;
  if (narrow) {
    return (
      <Group gap={4} wrap="nowrap">
        <Text size="xs" fw={600} c="dimmed" truncate>{text}</Text>
        <Button size="compact-xs" variant="subtle" onClick={onRestore}>Restore</Button>
      </Group>
    );
  }
  return (
    <Tooltip label={`${text} · Restore`} withArrow>
      <ActionIcon variant="subtle" size="xs" aria-label={`Restore ${column.label}`} onClick={onRestore}>
        <IconArrowBackUp size={12} />
      </ActionIcon>
    </Tooltip>
  );
}

/** Under the date, when the date has its own: its start time, and where it moved from. */
function DateOwnLine({ column }) {
  const parts = [];
  if (column.displayStart) {
    parts.push(`Starts ${startTimeText(column.displayStart)}`);
  }
  if (column.movedFrom) {
    parts.push(column.movedFrom);
  }
  if (!parts.length) {
    return null;
  }
  const text = parts.join(' · ');
  return <Text size="xs" c="dimmed" lh={1.2} truncate title={text} data-date-own>{text}</Text>;
}

/**
 * One date's heading, with its menu and "another day" calendar. Keyed by the
 * date, so a step to another date closes anything left open on this one
 * instead of carrying it over to the next.
 */
function DateHeading({ column, seriesTitle, narrow, unusual, onCommand, onShowChanges, onWhosHere, dateChanges }) {
  const [anotherDay, setAnotherDay] = useState(false);
  const [adding, setAdding] = useState(false);
  const [startTime, setStartTime] = useState(false);
  const own = dateChanges && column.dateChanges ? dateChanges : null;
  const restore = () => onCommand({ type: 'skip-occurrence', date: column.key, skipped: false });
  const move = (heldOn) => onCommand({ type: 'move-occurrence', date: column.key, held_on: heldOn });
  if (column.skipped) {
    return <SkippedHeading column={column} seriesTitle={seriesTitle} narrow={narrow} onRestore={restore} />;
  }
  return (
    <>
      <Group gap={4} wrap="nowrap" justify="space-between" w="100%">
        <Stack gap={0} miw={0}>
          <Text size="xs" fw={600} c={column.current ? undefined : 'dimmed'} miw={0} truncate>{column.label}</Text>
          {own && <DateOwnLine column={column} />}
        </Stack>
        {!column.readOnly && (
          <Group gap={2} wrap="nowrap" style={{ flexShrink: 0 }}>
            <UnusualPeople column={column} unusual={unusual} onOpen={() => onWhosHere?.(column.key)} />
            <ColumnMenu
              column={column}
              seriesTitle={seriesTitle}
              onCommand={onCommand}
              onShowChanges={onShowChanges}
              onAnotherDay={() => setAnotherDay(true)}
              onWhosHere={onWhosHere}
              onAddOneOff={own ? () => setAdding(true) : null}
              onStartTime={own ? () => setStartTime(true) : null}
            />
          </Group>
        )}
      </Group>
      {anotherDay && (
        <AnotherDayModal opened column={column} onClose={() => setAnotherDay(false)} onMove={move} />
      )}
      {own && adding && (
        <AddOneOffModal
          opened
          label={column.label}
          onClose={() => setAdding(false)}
          onAdd={(item) => own.addOneOff(column.key, item)}
        />
      )}
      {own && startTime && (
        <StartTimeModal
          opened
          label={column.label}
          value={column.displayStart}
          onClose={() => setStartTime(false)}
          onSave={(value) => own.setStartTime(column.key, value)}
        />
      )}
    </>
  );
}

/**
 * column: {key, label, current, readOnly, skipped, heldOn}
 * step: from the table, ‹ (previous) on the first date shown and › (next) on the last;
 *   each a function, or null at the end of the dates
 * onCommand(command): a change to the meeting (skip, restore, another day)
 * unusual: the people that make the week unlike usual (whosHere.unusualPeople)
 * onWhosHere(date): opens "Who's here…" for the date
 * dateChanges: {addOneOff(date, {title, target, action}), setStartTime(date, 'HH:MM'|null)},
 *   only when the household reads its open dates from the series files (else null):
 *   the ⋮ then offers "Add to this date only…" and "Start time…" on an open date,
 *   and the heading shows the date's own start time and where it moved from
 */
export default function DateColumnHeader({
  column, seriesTitle, narrow = false, step, unusual, onCommand, onShowChanges, onWhosHere, dateChanges = null,
}) {
  const heading = (
    <DateHeading
      key={column.key}
      column={column}
      seriesTitle={seriesTitle}
      narrow={narrow}
      unusual={unusual}
      onCommand={onCommand}
      onShowChanges={onShowChanges}
      onWhosHere={onWhosHere}
      dateChanges={dateChanges}
    />
  );
  return step ? <Stepper step={step}>{heading}</Stepper> : heading;
}
