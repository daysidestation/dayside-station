import React, { useEffect, useRef, useState } from 'react';
import { Avatar, Text, TextInput, Tooltip, UnstyledButton } from '@mantine/core';
import { IconDeviceTablet, IconDoor, IconHome, IconUser } from '@tabler/icons-react';
import { DaysideMediaPath } from '../../../lib/api.mjs';

const KIND_ICONS = { household: IconHome, room: IconDoor, device: IconDeviceTablet };

/**
 * A subject as people know it: a learner's photo, else an icon for the kind.
 * Mantine shows the child only when the photo does not load: an icon, not initials.
 */
export function SubjectAvatar({ subject, name, size = 24 }) {
  if (subject.kind === 'learner') {
    const src = DaysideMediaPath(`/static/img/users/${encodeURIComponent(subject.id)}`);
    return (
      <Avatar size={size} radius="xl" src={src} alt={name}>
        <IconUser size={size * 0.6} aria-hidden="true" />
      </Avatar>
    );
  }
  const Icon = KIND_ICONS[subject.kind] ?? IconUser;
  return (
    <Avatar size={size} radius="xl" variant="light" color="gray" aria-hidden="true">
      <Icon size={size * 0.6} />
    </Avatar>
  );
}

/**
 * A name edited where it stands, the way the Lists table edits a label:
 * click to edit, Enter or leaving the field keeps it, Escape puts it back.
 * An empty name is not kept.
 */
export function InlineName({ value, onCommit, disabled = false, hint }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const input = useRef(null);

  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  const start = () => {
    setDraft(value);
    setEditing(true);
  };
  const finish = (keep) => {
    setEditing(false);
    const next = draft.trim();
    if (keep && next && next !== value) onCommit(next);
  };

  if (editing) {
    return (
      <TextInput
        ref={input}
        size="xs"
        aria-label="Name in Home Assistant"
        value={draft}
        onChange={event => setDraft(event.currentTarget.value)}
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') finish(true);
          if (event.key === 'Escape') finish(false);
        }}
        styles={{ input: { minHeight: 24, height: 24 } }}
      />
    );
  }
  if (disabled) {
    return <Text size="sm" c="dimmed" truncate className="ha-bridge__name">{value}</Text>;
  }
  const label = (
    <UnstyledButton className="ha-bridge__editable ha-bridge__name" aria-label={`Rename ${value}`} onClick={start}>
      <Text size="sm" truncate>{value}</Text>
    </UnstyledButton>
  );
  return hint ? <Tooltip label={hint} position="top-start" openDelay={400}>{label}</Tooltip> : label;
}
