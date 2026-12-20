import React, { useEffect, useState } from 'react';
import { Badge, Button, Drawer, Group, Stack, Text, Title } from '@mantine/core';
import NfcAssignmentForm, { meaning } from './NfcAssignmentForm.jsx';

export default function NfcTagDetail({ detail, onClose, onRefresh, onSave, saving, error }) {
  // A background read can update history or permissions but never rebase an open edit.
  const [edit, setEdit] = useState(null);
  const allowed = detail?.editable && !detail.mapping?.protected && detail.revision;
  const canMap = allowed && detail.canMap;
  const canRemove = allowed && detail.canRemove && detail.kind !== 'unmapped';
  const permitted = edit?.remove ? canRemove : canMap;
  useEffect(() => {
    if (!permitted || !detail || edit?.original.uid !== detail.uid) setEdit(null);
  }, [detail, permitted, edit]);
  const submit = async (command) => {
    await onSave(command);
    setEdit(null);
  };
  const cancel = () => setEdit(null);
  const active = permitted && edit && edit.original.uid === detail.uid;
  return (
    <Drawer
      opened={Boolean(detail)}
      onClose={() => {
        if (!saving) active ? cancel() : onClose();
      }}
      closeOnEscape={!active && !saving}
      withCloseButton={!saving}
      title="Tag details"
      position="right"
    >
      {detail && (
        <Stack
          onKeyDown={(e) => {
            if (e.key === 'Escape' && active && !saving) cancel();
          }}
        >
          <Title order={3}>{detail.title || detail.mapping?.personId || detail.uid.slice(-4)}</Title>
          <Text ff="monospace">{detail.uid.slice(-4)}</Text>
          {detail.subtitle && <Text>{detail.subtitle}</Text>}
          {detail.editable === false && <Badge color="gray">Protected</Badge>}
          {detail.note && <Text>{detail.note}</Text>}
          {detail.mapping?.trigger && <Text>{meaning(detail.mapping, detail.readerActions, detail.ambienceRooms)}</Text>}
          {detail.kind === 'person' &&
            detail.readerActions?.map(({ reader, action }) => (
              <Text key={reader}>
                {reader} · {action}
              </Text>
            ))}
          {error && (
            <Text role="alert" c="red">
              {error}
            </Text>
          )}
          {active ? (
            edit.remove ? (
              <>
                <Text>
                  Remove{' '}
                  {meaning({ ...edit.original.mapping, title: edit.original.title }, edit.original.readerActions, edit.original.ambienceRooms)}?
                </Text>
                <Button
                  color="red"
                  disabled={saving}
                  loading={saving}
                  onClick={() =>
                    submit({
                      op: 'remove',
                      uid: edit.original.uid,
                      revision: edit.original.revision,
                    })
                  }
                >
                  Confirm removal
                </Button>
                <Button variant="subtle" disabled={saving} onClick={cancel}>
                  Cancel
                </Button>
              </>
            ) : (
              <NfcAssignmentForm detail={edit.original} onSave={submit} saving={saving} onCancel={cancel} />
            )
          ) : (
            <>
              {canMap && (
                <Button onClick={() => setEdit({ original: detail })}>
                  {detail.kind === 'unmapped' ? 'Assign media' : 'Change assignment'}
                </Button>
              )}
              {canRemove && (
                <Button variant="light" color="red" onClick={() => setEdit({ original: detail, remove: true })}>
                  Remove assignment
                </Button>
              )}
            </>
          )}
          <Group justify="space-between">
            <Title order={4}>History</Title>
            <Button variant="subtle" disabled={saving} onClick={onRefresh}>
              Refresh
            </Button>
          </Group>
          {detail.history?.length ? (
            detail.history.map((event) => (
              <Stack gap={0} key={event.eventId}>
                <Text>
                  {event.reader} · {event.outcome}
                </Text>
                <Text size="sm" c="dimmed">
                  {event.kind} · {new Date(event.atMs).toLocaleString()}
                </Text>
              </Stack>
            ))
          ) : (
            <Text c="dimmed">No recorded uses</Text>
          )}
        </Stack>
      )}
    </Drawer>
  );
}
