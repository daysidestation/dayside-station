import { useEffect, useRef, useState } from 'react';
import { Button, Group, Stack, Text, TextInput } from '@mantine/core';

const MAX = 100;

/** The household's name with an Edit action. `onRename(name)` saves it and settles once it can be shown. */
export default function HouseholdName({ name, fallback, onRename }) {
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const edit = useRef(null);
  const wasEditing = useRef(false);
  const editing = draft !== null;

  useEffect(() => {
    if (wasEditing.current && !editing) edit.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  const close = () => { setDraft(null); setError(null); };

  async function save(event) {
    event.preventDefault();
    if (saving) return;
    const next = draft.trim();
    if (!next) return setError('Enter a household name.');
    if (next === name) return close();
    setSaving(true);
    setError(null);
    try {
      await onRename(next);
      close();
    } catch (failure) {
      setError(failure.body?.error ?? 'The name could not be saved. Try again.');
    } finally {
      setSaving(false);
    }
  }

  if (!editing) return <Stack gap={4}>
    <Text size="xs" c="dimmed">Household Name</Text>
    <Group gap="xs" align="baseline" wrap="nowrap">
      <Text size="sm" fw={500} style={{ overflowWrap: 'anywhere' }}>{name || fallback}</Text>
      <Button ref={edit} flex="none" size="compact-sm" variant="subtle" aria-label="Edit household name" onClick={() => setDraft(name || '')}>Edit</Button>
    </Group>
  </Stack>;

  return <form onSubmit={save} onKeyDown={event => { if (event.key === 'Escape' && !saving) close(); }}>
    <TextInput label="Household Name" description="Shown on the sign-in page" autoFocus autoComplete="off" maxLength={MAX} maw={352}
      value={draft} error={error} readOnly={saving}
      onChange={event => { setDraft(event.currentTarget.value); setError(null); }} />
    <Group gap="xs" mt="sm">
      <Button type="submit" size="sm" loading={saving}>Save</Button>
      <Button size="sm" variant="default" disabled={saving} onClick={close}>Cancel</Button>
    </Group>
  </form>;
}
