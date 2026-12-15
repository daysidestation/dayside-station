// DateOwnModals.jsx — the dialogs of a date's own changes, opened from a
// date column's ⋮ when the household reads its open dates from the series
// files: something on that date only (a title and what it plays, through the
// row editor's content picker), the date's own start time and title; and,
// from the table's ⋮, a bonus meeting on any day (Phase 9); and, from a
// cell's ⋮, where an item comes on that date (its place in the TV's list).
import React, { useState } from 'react';
import {
  Box, Button, Group, Modal, SegmentedControl, Select, Stack, Text, TextInput, UnstyledButton,
} from '@mantine/core';
import { DatePicker, TimeInput } from '@mantine/dates';
import '@mantine/dates/styles.css';
import {
  ContentCombobox, ContentValueCard, useCatalogContentInfo,
} from '../../../../../__capabilities/content-catalog/browser/list-editor.jsx';

/** How a chosen target plays: an app opens, anything else plays. */
export function actionFor(target) {
  return /^app:/.test(target || '') ? 'Open' : 'Play';
}

/** What was picked, as the planner's cells show it (its title and picture, never its id). */
function PickedValue({ value, onStartEdit }) {
  const contentInfo = useCatalogContentInfo(value);
  return (
    <UnstyledButton aria-label="Change what it plays" onClick={onStartEdit} w="100%">
      <ContentValueCard value={value} contentInfo={contentInfo} />
    </UnstyledButton>
  );
}

/**
 * "Add to Sun, Jan 11 only": a title and what it plays. onAdd({title, target, action}).
 * A pick fills an empty title with what was picked.
 */
export function AddOneOffModal({ opened, label, onClose, onAdd }) {
  const [title, setTitle] = useState('');
  const [target, setTarget] = useState('');
  const ready = title.trim() && target;
  const pick = (value, item) => {
    setTarget(value || '');
    if (!title.trim() && item?.title) {
      setTitle(item.title);
    }
  };
  const add = () => {
    if (!ready) {
      return;
    }
    onAdd({ title: title.trim(), target, action: actionFor(target) });
    onClose();
  };
  return (
    <Modal opened={opened} onClose={onClose} title={`Add to ${label} only`} size="md">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">It shows on this date only. Other dates stay as they are.</Text>
        <TextInput
          label="Title"
          value={title}
          onChange={(event) => setTitle(event.currentTarget.value)}
          data-autofocus
        />
        <Box>
          <Text size="sm" fw={500} mb={4}>What it plays</Text>
          <ContentCombobox
            value={target}
            onChange={pick}
            placeholder="Search for what it plays"
            selectContainers
            renderValue={target ? ({ onStartEdit }) => <PickedValue value={target} onStartEdit={onStartEdit} /> : null}
          />
        </Box>
        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button onClick={add} disabled={!ready}>Add</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/**
 * "Start time for Sun, Jan 11": a time, or back to the usual time.
 * onSave('HH:MM' | null).
 */
export function StartTimeModal({ opened, label, value, onClose, onSave }) {
  const [time, setTime] = useState(value || '');
  const changed = Boolean(time) && time !== value;
  const save = (next) => {
    onSave(next);
    onClose();
  };
  return (
    <Modal opened={opened} onClose={onClose} title={`Start time for ${label}`} size="sm">
      <Stack gap="sm">
        <TimeInput
          label="Starts at"
          value={time}
          onChange={(event) => setTime(event.currentTarget.value)}
          data-autofocus
        />
        <Text size="xs" c="dimmed">For this date only. Other dates keep the usual time.</Text>
        <Group justify="space-between" gap="xs">
          {value ? <Button variant="subtle" onClick={() => save(null)}>Usual time</Button> : <span />}
          <Group gap="xs">
            <Button variant="default" onClick={onClose}>Cancel</Button>
            <Button onClick={() => save(time)} disabled={!changed}>Save</Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}

/**
 * "Title for Sun, Jan 11": the meeting's own name, shown in its heading, or
 * none. onSave(text | null).
 */
/**
 * Where `title` comes on one date: `choices` from tableModel's
 * placementChoices; `onPlace(placement)` with the one picked.
 */
export function PlaceModal({ opened, label, title, choices, current, onClose, onPlace }) {
  const [value, setValue] = useState(current);
  const picked = choices.find((choice) => choice.value === value);
  return (
    <Modal opened={opened} onClose={onClose} title={`Place ${title} on ${label}`} size="sm">
      <Stack gap="sm">
        <Select
          label="Comes"
          data={choices.map((choice) => ({ value: choice.value, label: choice.label }))}
          value={value}
          onChange={setValue}
          allowDeselect={false}
          comboboxProps={{ withinPortal: true }}
          data-autofocus
        />
        <Text size="xs" c="dimmed">For this meeting only. The table keeps its order; the TV list follows this.</Text>
        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button
            onClick={() => {
              onPlace(picked.placement);
              onClose();
            }}
            disabled={!picked || value === current}
          >
            Place
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

export function TitleModal({ opened, label, value, onClose, onSave }) {
  const [title, setTitle] = useState(value || '');
  const trimmed = title.trim();
  const save = (next) => {
    onSave(next);
    onClose();
  };
  return (
    <Modal opened={opened} onClose={onClose} title={`Title for ${label}`} size="sm">
      <Stack gap="sm">
        <TextInput
          label="Title"
          value={title}
          onChange={(event) => setTitle(event.currentTarget.value)}
          data-autofocus
        />
        <Text size="xs" c="dimmed">For this meeting only.</Text>
        <Group justify="space-between" gap="xs">
          {value ? <Button variant="subtle" onClick={() => save(null)}>No title</Button> : <span />}
          <Group gap="xs">
            <Button variant="default" onClick={onClose}>Cancel</Button>
            <Button onClick={() => save(trimmed)} disabled={!trimmed || trimmed === value}>Save</Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}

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

/**
 * "Add a meeting": a day (today or later; a meeting date makes a second
 * meeting that day) and what it starts with: a copy of the next meeting, or
 * nothing. onAdd(date, 'template' | 'empty').
 */
export function AddMeetingModal({ opened, today, onClose, onAdd }) {
  const [day, setDay] = useState(null);
  const [basis, setBasis] = useState('template');
  const add = () => {
    if (!day) {
      return;
    }
    onAdd(toIsoDate(day), basis);
    onClose();
  };
  return (
    <Modal opened={opened} onClose={onClose} title="Add a meeting" size="auto">
      <Stack gap="sm" align="center">
        <DatePicker
          value={day}
          onChange={(value) => value && setDay(value)}
          defaultDate={fromIsoDate(today)}
          minDate={fromIsoDate(today)}
          // Any day can hold a meeting: no day is set apart as a weekend.
          weekendDays={[]}
        />
        <Stack gap={4} w="100%">
          <Text size="sm" fw={500}>It starts with</Text>
          <SegmentedControl
            fullWidth
            value={basis}
            onChange={setBasis}
            data={[
              { value: 'template', label: 'A copy of the next meeting' },
              { value: 'empty', label: 'Empty' },
            ]}
          />
        </Stack>
        <Group justify="flex-end" gap="xs" w="100%">
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button onClick={add} disabled={!day}>Add</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
