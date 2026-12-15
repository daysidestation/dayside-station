// DateOwnModals.jsx — the two dialogs of a date's own changes, opened from a
// date column's ⋮ when the household reads its open dates from the series
// files: something on that date only (a title and what it plays, through the
// row editor's content picker), and the date's own start time.
import React, { useState } from 'react';
import { Box, Button, Group, Modal, Stack, Text, TextInput, UnstyledButton } from '@mantine/core';
import { TimeInput } from '@mantine/dates';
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
        <Text size="sm" c="dimmed">It shows on this date only. The other weeks stay as they are.</Text>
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
        <Text size="xs" c="dimmed">For this date only. The other weeks keep the usual time.</Text>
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
