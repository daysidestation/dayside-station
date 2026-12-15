// WhosHereModal.jsx — "Who's here…" for one meeting date: the people here
// that date, each with portrait and name. Someone always here can be away
// that week; someone here for that date only can be taken off it; anyone
// else is found by name and added for that date, or added as a new guest.
import React, { useState } from 'react';
import { Avatar, Button, Combobox, Group, Modal, Stack, Text, TextInput, useCombobox } from '@mantine/core';
import { portrait } from './PlayersSection.jsx';
import { addPersonCommand, addablePeople, peopleOn, samePerson } from './whosHere.js';
import { createDistinctGuest } from '../../../../../__capabilities/household-identity/portable/distinctGuest.mjs';

const MATCHES_SHOWN = 8;
const NEW_GUEST = 'new-guest';

function PersonName({ display, dimmed = false }) {
  return (
    <Group gap={8} wrap="nowrap" opacity={dimmed ? 0.45 : 1}>
      <Avatar size={26} radius="xl" src={portrait(display.avatar)} alt="" />
      <Text size="sm" truncate>{display.name}</Text>
    </Group>
  );
}

/** A small text button whose label names the person it is for. */
function PersonAction({ name, label, onClick, color = 'gray' }) {
  return (
    <Button size="compact-xs" variant="subtle" color={color} aria-label={`${label}: ${name}`} onClick={onClick}>
      {label}
    </Button>
  );
}

/** One person on the date's list, with the one change that fits them. */
function PersonLine({ person, onAway, onBack, onRemove }) {
  const name = person.display.name;
  let action = <PersonAction name={name} label="Not coming" onClick={onRemove} />;
  if (!person.entry.person) {
    action = null;
  } else if (person.standing) {
    action = person.away
      ? <PersonAction name={name} label="Back this week" onClick={onBack} color={undefined} />
      : <PersonAction name={name} label="Away this week" onClick={onAway} />;
  }
  return (
    <Group justify="space-between" wrap="nowrap" gap="xs" data-testid="whos-here-person">
      <PersonName display={person.display} dimmed={person.away} />
      {action}
    </Group>
  );
}

function keyOf(entry) {
  return `${entry.person.kind}:${entry.person.id}`;
}

function namesOf(display) {
  return [display?.name, display?.label].filter(Boolean).map((name) => name.toLowerCase());
}

function named(entry, wanted) {
  return namesOf(entry.display).includes(wanted);
}

/**
 * Why a typed name can't be a new guest: someone in the directory or on the
 * list has it. Words for an archived guest or someone already here; null
 * when the name is free or belongs to someone the search offers.
 */
function nameTaken({ wanted, typed, directory, listed }) {
  if (listed.some((person) => named(person, wanted))) {
    return { taken: true, note: `${typed} is already here` };
  }
  const known = directory.filter((entry) => named(entry, wanted));
  if (!known.length) {
    return { taken: false, note: null };
  }
  const archivedOnly = known.every((entry) => entry.active === false);
  return { taken: true, note: archivedOnly ? `${typed} is an archived guest` : null };
}

/**
 * Search the directory by name. With no one anywhere by that name, the last
 * option adds the typed name as a new guest.
 */
function AddSomeone({ candidates, directory, listed, onAdd, onAddGuest, busy }) {
  const [query, setQuery] = useState('');
  const combobox = useCombobox({ onDropdownClose: () => combobox.resetSelectedOption() });
  const typed = query.trim();
  const wanted = typed.toLowerCase();
  const matches = candidates
    .filter((entry) => !wanted || namesOf(entry.display).some((name) => name.includes(wanted)))
    .slice(0, MATCHES_SHOWN);
  const { taken, note } = typed ? nameTaken({ wanted, typed, directory, listed }) : { taken: true, note: null };
  const offerGuest = !taken;

  const pick = async (value) => {
    setQuery('');
    combobox.closeDropdown();
    if (value === NEW_GUEST) {
      const added = await onAddGuest(typed);
      if (!added) {
        setQuery(typed);
      }
    } else {
      const entry = candidates.find((candidate) => keyOf(candidate) === value);
      if (entry) {
        onAdd(entry);
      }
    }
  };

  return (
    <Combobox store={combobox} onOptionSubmit={pick} withinPortal={false}>
      <Combobox.Target>
        <TextInput
          size="xs"
          placeholder="Add someone…"
          aria-label="Add someone"
          value={query}
          disabled={busy}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            combobox.openDropdown();
          }}
          onFocus={() => combobox.openDropdown()}
          onBlur={() => combobox.closeDropdown()}
        />
      </Combobox.Target>
      <Combobox.Dropdown hidden={!matches.length && !offerGuest && !note}>
        <Combobox.Options>
          {matches.map((entry) => (
            <Combobox.Option value={keyOf(entry)} key={keyOf(entry)}>
              <PersonName display={entry.display} />
            </Combobox.Option>
          ))}
          {note && (
            <Combobox.Option value="note" disabled>
              <Text size="sm" c="dimmed">{note}</Text>
            </Combobox.Option>
          )}
          {offerGuest && (
            <Combobox.Option value={NEW_GUEST}>
              <Text size="sm">{`Add "${typed}" as a guest`}</Text>
            </Combobox.Option>
          )}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  );
}

/**
 * date / dateLabel: the meeting date and its words ("Tonight", "Thu Dec 10")
 * program: the program as shown; directory: usePeopleDirectory's people
 * onCommands(commands): the changes, sent through the outbox
 * createGuest(name): adds a named guest to the directory, resolving to its entry
 */
export default function WhosHereModal({ date, dateLabel, program, directory, onCommands, createGuest, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const people = peopleOn(program, directory, date);
  const candidates = addablePeople(program, directory, date);

  const setAway = (person, away) => {
    onCommands([{ type: 'set-away', person: person.entry.person, date, away }]);
  };
  const remove = (person) => onCommands([{ type: 'remove-person', person: person.entry.person, date }]);
  const add = (entry) => onCommands([addPersonCommand(program, entry.person, date)]);
  const addGuest = async (name) => {
    setBusy(true);
    setError('');
    try {
      // A guest the directory gives for this name who is already here is someone
      // else: the next numbered name is tried ("Name 2"), as everywhere.
      const taken = (entry) => people.some((person) => samePerson(person.entry.person, entry.person));
      const entry = await createDistinctGuest({ name, createGuest, taken });
      add(entry);
      return true;
    } catch {
      setError(`Couldn't add ${name}. Try again.`);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened onClose={onClose} title={`Who's here · ${dateLabel}`} size={360}>
      <Stack gap={6}>
        {people.map((person) => (
          <PersonLine
            key={person.key}
            person={person}
            onAway={() => setAway(person, true)}
            onBack={() => setAway(person, false)}
            onRemove={() => remove(person)}
          />
        ))}
        {!people.length && <Text size="sm" c="dimmed">No one yet.</Text>}
        <AddSomeone
          candidates={candidates}
          directory={directory}
          listed={people}
          onAdd={add}
          onAddGuest={addGuest}
          busy={busy}
        />
        {error && <Text size="xs" c="red" role="alert">{error}</Text>}
      </Stack>
    </Modal>
  );
}
