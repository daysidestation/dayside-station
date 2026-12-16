import React, { useEffect, useRef, useState } from 'react';
import { Avatar, Text, TextInput, Tooltip, UnstyledButton } from '@mantine/core';
import { IconDeviceTablet, IconDoor, IconHome, IconUser } from '@tabler/icons-react';
import { MemberAvatar } from '../shared/MemberAvatar.jsx';

const KIND_ICONS = { household: IconHome, room: IconDoor, device: IconDeviceTablet };

/** A subject as people know it: a learner's photo, else an icon for the kind. */
export function SubjectAvatar({ subject, name, size = 24 }) {
  if (subject.kind === 'learner') return <MemberAvatar id={subject.id} name={name} size={size} />;
  const Icon = KIND_ICONS[subject.kind] ?? IconUser;
  return (
    <Avatar size={size} radius="xl" variant="light" color="gray" aria-hidden="true">
      <Icon size={Math.round(size * 0.6)} />
    </Avatar>
  );
}

/**
 * A name edited where it stands, the way the Lists table edits a label:
 * click to edit; Enter or leaving the field keeps it; Escape puts it back
 * and never saves. After Enter or Escape focus returns to the name, so the
 * keyboard stays in the row. `rowLabel` names the row for assistive tech.
 */
export function InlineName({ value, rowLabel, onCommit, disabled = false, hint }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const input = useRef(null);
  const button = useRef(null);
  const done = useRef(false);
  const refocus = useRef(false);

  useEffect(() => {
    if (editing) {
      input.current?.select();
    } else if (refocus.current) {
      refocus.current = false;
      button.current?.focus();
    }
  }, [editing]);

  const start = () => {
    done.current = false;
    setDraft(value);
    setEditing(true);
  };
  // One ending per edit: Escape followed by the blur of the closing field must not save.
  const finish = (keep, { returnFocus = false } = {}) => {
    if (done.current) return;
    done.current = true;
    refocus.current = returnFocus;
    setEditing(false);
    const next = draft.trim();
    if (keep && next && next !== value) onCommit(next);
  };

  if (editing) {
    return (
      <TextInput
        ref={input}
        size="xs"
        className="ha-bridge__name-input"
        aria-label={`Name in Home Assistant for ${rowLabel}`}
        value={draft}
        onChange={event => setDraft(event.currentTarget.value)}
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') finish(true, { returnFocus: true });
          if (event.key === 'Escape') finish(false, { returnFocus: true });
        }}
      />
    );
  }
  if (disabled) {
    return <Text size="sm" c="dimmed" truncate className="ha-bridge__name">{value}</Text>;
  }
  const label = (
    <UnstyledButton
      ref={button}
      className="ha-bridge__editable ha-bridge__name"
      aria-label={`Rename ${rowLabel}: ${value}`}
      onClick={start}
    >
      <Text size="sm" truncate>{value}</Text>
    </UnstyledButton>
  );
  if (!hint) return label;
  return <Tooltip label={hint} position="top-start" openDelay={400}>{label}</Tooltip>;
}
