// MeetingDayModal.jsx — "Meeting day…": move the series to another day of the
// week. Every date from the next meeting on moves with it (the server does
// the move); the modal previews where the next meeting lands.
import React, { useEffect, useMemo, useState } from 'react';
import { Button, Group, Modal, Select, Stack, Text } from '@mantine/core';
import { meetingDayChange } from '../../portable/meetingDay.mjs';
import { DAY_OPTIONS } from './dayLabels.js';
import { newDateOpId } from './useDateChanges.jsx';

const MONTH_DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
const WEEKDAY = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' });

const REFUSALS = {
  meeting_tonight: 'The meeting is tonight. Change the day once it is over.',
  revision_conflict: 'The series changed on another device. Close this and try again.',
  meeting_not_held: 'A past meeting is still being filled in. Try again later.',
  meeting_day_too_far: 'That would move the next meeting more than six days. Choose a nearer day.',
  date_conflict: 'A new meeting date already has its own changes. Clear them, then try again.',
  series_archived: 'This series is archived.',
  meeting_day_not_yet: 'A meeting on the old day is still planned before the new day starts. Change the day once it is over.',
  planner_series: 'The planner changed. Close this and reload the page.',
};

function asDate(date) {
  return new Date(`${date}T00:00:00Z`);
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** "Dec 14 becomes Sun, Dec 13. Every meeting from Dec 14 on moves 1 day earlier." */
function previewText({ from, first, shift }) {
  const target = asDate(first);
  const moved = `${MONTH_DAY.format(asDate(from))} becomes ${WEEKDAY.format(target)}, ${MONTH_DAY.format(target)}.`;
  const direction = shift < 0 ? 'earlier' : 'later';
  const every = `Every meeting from ${MONTH_DAY.format(asDate(from))} on moves ${plural(Math.abs(shift), 'day')} ${direction}.`;
  return `${moved} ${every}`;
}

/** What choosing `day` would do now, or null when it cannot be worked out. */
function useChange(table, day, now) {
  return useMemo(() => {
    if (!table || !day) {
      return null;
    }
    try {
      const calendar = table.series.calendar;
      const occurrences = table.program?.occurrences || {};
      // The server places the next meeting after the last held one; the table's held columns show it.
      const held = (table.columns || []).filter((column) => column.held && !column.skipped);
      const lastHeld = held.length ? held[held.length - 1].date : null;
      return meetingDayChange({ now: now(), calendar, occurrences, meetingDay: day, lastHeld });
    } catch {
      return null;
    }
  }, [table, day, now]);
}

function Preview({ change }) {
  if (!change) {
    return null;
  }
  if (change.tonight) {
    return <Text size="sm" c="red">{REFUSALS.meeting_tonight}</Text>;
  }
  if (change.unchanged) {
    return <Text size="sm" c="dimmed">The series meets on this day now.</Text>;
  }
  if (change.tooFar) {
    return <Text size="sm" c="red">{REFUSALS.meeting_day_too_far}</Text>;
  }
  return <Text size="sm" data-testid="meeting-day-preview">{previewText(change)}</Text>;
}

export default function MeetingDayModal({
  opened, table, client, seriesId, onSaved, onClose, pendingChanges = false, now = () => new Date(),
}) {
  const currentDay = table?.series.calendar.meeting_day ?? null;
  const [day, setDay] = useState(currentDay);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (opened) {
      setDay(currentDay);
      setError('');
    }
  }, [opened, currentDay]);

  const change = useChange(table, day, now);
  const allowed = Boolean(change) && !change.unchanged && !change.tonight && !change.tooFar;
  const canSave = allowed && !pendingChanges && !saving;

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      if (table.planner === 'series') {
        // On the series (Phase 10): one series command from the first new-day date; the server moves what was planned with it.
        const rule = { frequency: table.series.calendar.frequency || 'weekly', day };
        const commands = [{ aggregate: 'series', type: 'changeRecurrence', rule, since: change.first }];
        await client.dateCommands(seriesId, { op_id: newDateOpId(), commands, said: { type: 'meeting-day', day } });
      } else {
        await client.changeMeetingDay(seriesId, day, table.series.etag);
      }
      onSaved?.();
      onClose();
    } catch (failure) {
      setError(REFUSALS[failure.code] || failure.message || 'Could not change the meeting day');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title="Meeting day" size="sm">
      <Stack gap="sm">
        <Select
          label="Meets on"
          data={DAY_OPTIONS}
          value={day}
          onChange={(value) => value && setDay(value)}
          allowDeselect={false}
          w={180}
        />
        <Preview change={change} />
        {allowed && pendingChanges && (
          <Text size="sm" c="dimmed">Waiting for your other changes to save first.</Text>
        )}
        {error && <Text size="sm" c="red" role="alert">{error}</Text>}
        <Group justify="flex-end" gap="xs">
          <Button variant="subtle" size="xs" onClick={onClose}>Cancel</Button>
          <Button size="xs" onClick={save} disabled={!canSave} loading={saving}>Save</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
