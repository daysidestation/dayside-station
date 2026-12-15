// PlayersSection.jsx — who plays an activity and the activity's own settings
// for them: everyone, or a chosen few by portrait, then the activity's
// participant editor, in the planner's row settings (useRowSettings.jsx).
import React, { useEffect, useState } from 'react';
import { Avatar, Checkbox, Combobox, Group, Radio, Stack, Text, TextInput, useCombobox } from '@mantine/core';
import { DaylightMediaPath } from '../../../../../frontend/src/lib/api.mjs';
import { parameterFlags } from './parameterFlags.js';

/** The participant selection an activity starts with, from what it supports. */
export function defaultParticipants(descriptor) {
  const everyoneAllowed = !descriptor?.selectorSupport || descriptor.selectorSupport.includes('all');
  return everyoneAllowed ? { mode: 'plan' } : { mode: 'explicit', ids: [] };
}

/** A new setup for an activity whose editor is registered. */
export function newSetup({ action, descriptor, editor }) {
  return {
    schema: 'agenda-activity-setup/v1',
    action,
    participants: defaultParticipants(descriptor),
    consumer: descriptor.consumer,
    settings: editor.defaultSettings(),
  };
}

/** The parameter editor registered for the descriptor's item type (id and version), or null. */
export function editorFor(descriptor, editors) {
  if (!descriptor?.consumer || typeof editors?.resolve !== 'function') {
    return null;
  }
  return editors.resolve(descriptor.consumer);
}

/** Whether a saved setup was made for another version of the activity: its players need setting again. */
export function setupOutdated(setup, descriptor) {
  if (!setup || !descriptor?.consumer) {
    return false;
  }
  return setup.consumer.id !== descriptor.consumer.id || setup.consumer.version !== descriptor.consumer.version;
}

export function portrait(avatar) {
  if (avatar?.kind !== 'user-avatar') {
    return null;
  }
  return DaylightMediaPath(`/static/img/users/${encodeURIComponent(avatar.userId)}`);
}

function PersonLabel({ person }) {
  return (
    <Group gap={6} wrap="nowrap">
      <Avatar size={22} radius="xl" src={portrait(person.display?.avatar)} alt="" />
      <span>{person.display?.name}</span>
    </Group>
  );
}

const MATCHES_SHOWN = 8;

/**
 * "Add person…": search the household's people and named guests by name and
 * add one. Results show portrait and name; nothing is added until one is picked.
 * candidates: [{person: {kind, id}, display: {name, avatar}}]
 */
function PersonSearch({ candidates, onAdd, disabled }) {
  const [query, setQuery] = useState('');
  const combobox = useCombobox({ onDropdownClose: () => combobox.resetSelectedOption() });
  const wanted = query.trim().toLowerCase();
  const matches = candidates
    .filter((entry) => !wanted || (entry.display?.name || '').toLowerCase().includes(wanted))
    .slice(0, MATCHES_SHOWN);
  const keyOf = (entry) => `${entry.person.kind}:${entry.person.id}`;
  const pick = (key) => {
    const entry = candidates.find((candidate) => keyOf(candidate) === key);
    if (entry) {
      onAdd(entry);
    }
    setQuery('');
    combobox.closeDropdown();
  };
  return (
    <Combobox store={combobox} onOptionSubmit={pick} withinPortal={false}>
      <Combobox.Target>
        <TextInput
          size="xs"
          w={220}
          placeholder="Add person…"
          aria-label="Add person"
          value={query}
          disabled={disabled}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            combobox.openDropdown();
          }}
          onFocus={() => combobox.openDropdown()}
          onBlur={() => combobox.closeDropdown()}
        />
      </Combobox.Target>
      <Combobox.Dropdown hidden={!matches.length}>
        <Combobox.Options>
          {matches.map((entry) => (
            <Combobox.Option value={keyOf(entry)} key={keyOf(entry)}>
              <PersonLabel person={entry} />
            </Combobox.Option>
          ))}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  );
}

/**
 * setup: the activity setup ({participants, settings, …})
 * people: everyone who could play ([{id, display: {name, avatar}}])
 * onChange(setup): the changed setup, saved by the host
 * candidates / onAddPerson(entry): with both, "Add person…" adds someone not
 *   among `people` (a guest for the date being planned)
 */
export default function PlayersSection({
  setup, people, descriptor, editor, onChange, readOnly = false, everyoneLabel = 'Everyone', name,
  candidates, onAddPerson, known,
}) {
  const [remapError, setRemapError] = useState(null);
  useEffect(() => setRemapError(null), [setup.settings]);
  const update = (changes) => onChange({ ...setup, ...changes });
  const allIds = people.map((person) => person.id);

  const changeSelection = (participants) => {
    const previous = setup.participants.mode === 'plan' ? allIds : setup.participants.ids;
    const next = participants.mode === 'plan' ? allIds : participants.ids;
    const removedIds = previous.filter((id) => !next.includes(id));
    const removed = Object.fromEntries(removedIds.map((id) => [id, null]));
    try {
      let settings = setup.settings;
      if (removedIds.length) {
        settings = editor.remapParticipantKeys({ settings: setup.settings, keyMap: removed });
      }
      setRemapError(null);
      update({ participants, settings });
    } catch (error) {
      setRemapError({ field: error.field || 'settings', message: error.message });
    }
  };

  const everyone = setup.participants.mode === 'plan';
  const byId = new Map(people.map((person) => [person.id, person]));
  const chosen = everyone ? people : setup.participants.ids.map((id) => byId.get(id)).filter(Boolean);
  const selected = chosen.map((person) => ({
    ...person,
    display: person.display || { name: person.person?.id || 'Guest', avatar: null },
  }));
  const supports = (mode) => !descriptor?.selectorSupport || descriptor.selectorSupport.includes(mode);
  const hasRange = Number.isInteger(descriptor?.minParticipants) && Number.isInteger(descriptor?.maxParticipants);
  const toggle = (id, checked) => {
    const ids = checked ? [...setup.participants.ids, id] : setup.participants.ids.filter((other) => other !== id);
    changeSelection({ mode: 'explicit', ids });
  };
  const Panel = editor.Panel;
  const group = `selection-${name}`;
  const flags = parameterFlags({ descriptor, editor, setup, people, known });
  const flagged = [...flags.degraded, ...flags.dropped];

  return (
    <Stack gap={6}>
      {remapError && <Text size="xs" c="red" role="alert">{remapError.field}: {remapError.message}</Text>}
      {flagged.length > 0 && (
        <Stack gap={2} role="status" aria-label="Settings to check">
          {flagged.map((flag) => (
            <Text size="xs" c="orange" key={`${flag.person || ''}:${flag.field || flag.key}`}>{flag.text}</Text>
          ))}
        </Stack>
      )}
      <Group gap="md" align="center">
        <Radio
          size="xs"
          label={everyoneLabel}
          name={group}
          checked={everyone}
          disabled={readOnly || !supports('all')}
          onChange={() => changeSelection({ mode: 'plan' })}
        />
        <Radio
          size="xs"
          label="Choose participants"
          name={group}
          checked={!everyone}
          disabled={readOnly || !supports('explicit')}
          onChange={() => changeSelection({ mode: 'explicit', ids: [] })}
        />
        {hasRange && (
          <Text size="xs" c="dimmed">Allowed: {descriptor.minParticipants}–{descriptor.maxParticipants}</Text>
        )}
      </Group>
      {!everyone && (
        <Group gap="sm">
          {people.map((person) => (
            <Checkbox
              size="xs"
              key={person.id}
              aria-label={person.display?.name || 'Guest'}
              label={<PersonLabel person={person} />}
              checked={setup.participants.ids.includes(person.id)}
              disabled={readOnly}
              onChange={(event) => toggle(person.id, event.currentTarget.checked)}
            />
          ))}
          <Text size="xs" c="dimmed">Removing someone clears their individual settings.</Text>
        </Group>
      )}
      {onAddPerson && candidates?.length > 0 && (
        <PersonSearch candidates={candidates} onAdd={onAddPerson} disabled={readOnly} />
      )}
      <Panel
        settings={setup.settings}
        participants={selected}
        readOnly={readOnly}
        onChange={(settings) => update({ settings })}
      />
    </Stack>
  );
}
