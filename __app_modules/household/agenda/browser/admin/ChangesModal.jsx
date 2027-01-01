import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { TableShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
// ChangesModal.jsx — "Changes this week": the changes made to one meeting
// date, newest first, each with Restore (which undoes it). A date's own
// change (an entry naming its `aggregate`) is undone as one.
import React, { useEffect, useState } from 'react';
import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import { ContentValueCard, useCatalogContentInfo } from '../../../../../__capabilities/content-catalog/browser/list-editor.jsx';
import { describeChange } from './commandWords.js';

function timeOf(at) {
  return new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** The value a change set, when it set one content value. */
function valueSet(entry) {
  const input = entry.after?.value?.input;
  return typeof input === 'string' ? input : null;
}

function ChangeValue({ value }) {
  const contentInfo = useCatalogContentInfo(value);
  return <ContentValueCard value={value} contentInfo={contentInfo} />;
}

/** Whether a set-away change made someone away (true) or back (false). */
function awayOf(entry) {
  const presence = entry.after?.presence?.[0];
  return presence?.list === 'away' ? presence.member : undefined;
}

/** Who made a change, when the directory can name them. */
function byWhom(entry, words) {
  if (!entry.actor || typeof words?.personName !== 'function') {
    return null;
  }
  return words.personName({ kind: 'user', id: entry.actor }) || null;
}

function ChangeLine({ entry, words, onRestore }) {
  const target = entry.target || {};
  // A planner edit on the series (Phase 10) carries the planner's own words for it.
  const change = entry.said ? { ...entry.said } : {
    type: entry.type, row: target.row, second: target.second, date: target.date, person: target.person,
    away: awayOf(entry), title: target.title, hidden: target.hidden, value: target.value,
  };
  const value = entry.said ? (entry.said.value?.input ?? null) : valueSet(entry);
  const who = byWhom(entry, words);
  return (
    <Group gap="sm" wrap="nowrap" justify="space-between" className="agenda-change">
      <Text size="xs" c="dimmed" w={56}>{timeOf(entry.at)}</Text>
      <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
        <Text size="sm" lineClamp={2}>{describeChange(change, words)}</Text>
        {who && <Text size="xs" c="dimmed">{who}</Text>}
        {value && <ChangeValue value={value} />}
        {/* Under the entry, not beside it: a phone keeps the whole width for what changed. */}
        {entry.undoable === false && <Text size="xs" c="dimmed" fs="italic">Can no longer be undone</Text>}
      </Stack>
      {entry.undoable !== false
        && <Button size="compact-xs" variant="subtle" onClick={() => onRestore(entry)}>Restore</Button>}
    </Group>
  );
}

function modalTitle(date, words) {
  if (!date || !words) {
    return '';
  }
  const label = words.dateLabel(date);
  return label === 'Tonight' ? 'Changes tonight' : `Changes for ${label}`;
}

export default function ChangesModal({
  opened, date, client, seriesId, words, onRestore, onRestoreDateChange, onClose,
}) {
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!opened || !date) {
      return undefined;
    }
    let current = true;
    setEntries(null);
    setError('');
    client.journal(seriesId, { date })
      .then(({ document }) => {
        if (current) {
          setEntries(document.entries.filter((entry) => entry.type !== 'journal-gap'));
        }
      })
      .catch((failure) => {
        if (current) {
          setError(failure.message || 'Could not read the changes');
        }
      });
    return () => {
      current = false;
    };
  }, [opened, date, client, seriesId]);

  const restore = (entry) => {
    if (entry.aggregate && onRestoreDateChange) {
      onRestoreDateChange(entry.op_id);
    } else {
      onRestore(entry.op_id);
    }
    onClose();
  };
  const title = modalTitle(date, words);

  return (
    <Modal opened={opened} onClose={onClose} title={title} size="md">
      <Stack gap="xs">
        {error && <Text size="sm" c="red">{error}</Text>}
        {!error && !entries && <DataSlot componentId="ChangesModal" regionId="content" name="changes" outcome="loading"
          placeholder={ChangesModalShape} role="status" aria-label="Loading changes" />}
        {entries?.length === 0 && <Text size="sm" c="dimmed">No changes yet.</Text>}
        {entries?.map((entry) => (
          <ChangeLine key={entry.op_id} entry={entry} words={words} onRestore={restore} />
        ))}
      </Stack>
    </Modal>
  );
}

function ChangesModalShape() {
  return <TableShape count={5} columns={['20%', '40%', '40%']} />;
}
