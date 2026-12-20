// useRowSettings.jsx — what the planner adds to each row of the list table:
// the "Over time" and "Players" sections of the parameters modal, and the
// Config column's marks (the row fills itself; its players need setting again).
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { IconAlertTriangle, IconArrowsShuffle, IconListNumbers } from '@tabler/icons-react';
import OverTimeSection from './OverTimeSection.jsx';
import PlayersSection, { editorFor, newSetup, setupOutdated } from './PlayersSection.jsx';
import { hasParameterFlags, parameterFlags } from './parameterFlags.js';
import { itemActionLabel, itemInput } from './tableModel.js';
import { addPersonCommand, addablePeople, displayOf, peopleOn } from './whosHere.js';

const FILLS_ITSELF = {
  rotate: { icon: IconArrowsShuffle, label: 'Takes turns by itself' },
  next: { icon: IconListNumbers, label: 'Goes on in order by itself' },
};

/** The row's target in the authored encoding the launch describer reads. */
function authoredTarget(item) {
  const input = itemInput(item);
  if (!input) {
    return null;
  }
  const action = itemActionLabel(item).toLowerCase();
  const value = action === 'open' ? input.replace(/^app:/, '') : { contentId: input };
  return { action, target: { kind: 'authored-action', value } };
}

/** What each row's activity accepts for players, by row id ({} until known). */
function useDescriptors(client, program) {
  const [descriptors, setDescriptors] = useState({});
  const targets = useMemo(() => {
    if (!program) {
      return [];
    }
    return Object.entries(program.rows)
      .map(([rowId, row]) => ({ rowId, authored: authoredTarget(row.item || {}) }))
      .filter((entry) => entry.authored);
  }, [program]);
  const signature = JSON.stringify(targets);

  useEffect(() => {
    if (!targets.length || typeof client.describe !== 'function') {
      return undefined;
    }
    let current = true;
    const describeOne = async ({ rowId, authored }) => {
      try {
        const { document } = await client.describe(authored.target, authored.action);
        return [rowId, document || null];
      } catch {
        return [rowId, null];
      }
    };
    Promise.all(targets.map(describeOne)).then((entries) => {
      if (current) {
        setDescriptors(Object.fromEntries(entries));
      }
    });
    return () => {
      current = false;
    };
  }, [client, signature]); // eslint-disable-line react-hooks/exhaustive-deps
  return descriptors;
}

/**
 * The people here on the date being planned, with names and portraits, and
 * the directory's others, who "Add person…" can bring.
 */
function usePeople(program, directory, plannedDate) {
  return useMemo(() => {
    const listed = peopleOn(program, directory, plannedDate);
    const people = listed.filter((person) => !person.away).map((person) => ({ ...person.entry, display: person.display }));
    // Everyone the planner can name, away or not, so a flag can say who it is about.
    const known = (program?.people || []).map((entry) => ({ ...entry, display: displayOf(entry, directory) }));
    const candidates = addablePeople(program, directory, plannedDate);
    return { people, known, candidates };
  }, [program, directory, plannedDate]);
}

/**
 * { indicatorsFor, paramSectionsFor } for ListDraftEditor.
 * onRowChange(rowId, changes) saves a row's own settings ({rule} or {setup}).
 * directory: the people directory's entries (usePeopleDirectory).
 * plannedDate / onCommands(commands): "Add person…" brings someone for that date.
 */
export function useRowSettings({
  client, seriesId, program, directory, editors, onRowChange, plannedDate, onCommands,
}) {
  const descriptors = useDescriptors(client, program);
  const { people, known, candidates } = usePeople(program, directory, plannedDate);

  // A guest for the date being planned; chosen players gain them too.
  const addPerson = useCallback((rowId, setup, entry) => {
    const command = addPersonCommand(program, entry.person, plannedDate);
    const id = command.id;
    const commands = [command];
    const chosen = setup.participants.mode === 'explicit' ? setup.participants.ids : null;
    if (chosen && !chosen.includes(id)) {
      const participants = { mode: 'explicit', ids: [...chosen, id] };
      commands.push({ type: 'update-row', row: rowId, changes: { setup: { ...setup, participants } } });
    }
    onCommands?.(commands);
  }, [program, plannedDate, onCommands]);
  const checkRule = useCallback((within) => client.checkRule(seriesId, within), [client, seriesId]);

  const indicatorsFor = useCallback((item) => {
    const row = program?.rows[item.uid];
    if (!row) {
      return [];
    }
    const marks = [];
    const fills = FILLS_ITSELF[row.rule?.kind];
    if (fills) {
      marks.push({ key: 'over-time', ...fills });
    }
    const descriptor = descriptors[item.uid];
    if (setupOutdated(row.setup, descriptor)) {
      const label = `${row.label || row.title} needs its players set again`;
      marks.push({ key: 'players', icon: IconAlertTriangle, label });
    } else if (row.setup && hasParameterFlags(parameterFlags({ descriptor, editor: editorFor(descriptor, editors), setup: row.setup, people, known }))) {
      const label = `${row.label || row.title} has settings to check`;
      marks.push({ key: 'settings', icon: IconAlertTriangle, label });
    }
    return marks;
  }, [program, descriptors, editors, people, known]);

  const paramSectionsFor = useCallback((item) => {
    const row = program?.rows[item.uid];
    if (!row) {
      return [];
    }
    const sections = [{
      key: 'over-time',
      title: 'Over time',
      render: () => (
        <OverTimeSection
          row={row}
          shownInput={item.input}
          checkRule={checkRule}
          onChange={(changes) => onRowChange(item.uid, changes)}
        />
      ),
    }];
    const descriptor = descriptors[item.uid];
    const input = item.input || itemInput(row.item);
    if (onCommands && plannedDate && /^app:lesson\//.test(input)) {
      sections.push({
        key: 'lesson-roles',
        title: 'Lesson assignments',
        render: () => <LessonAssignments input={input} date={plannedDate} people={people}
          onSave={value => onCommands([{ type: 'set-cell', row: item.uid, date: plannedDate,
            value: { input: value, once: true, carry: false }, prev: { input } }])} />,
      });
    }
    const editor = editorFor(descriptor, editors);
    if (editor) {
      const outdated = setupOutdated(row.setup, descriptor);
      const action = itemActionLabel(row.item || {}).toLowerCase();
      const setup = outdated || !row.setup ? newSetup({ action, descriptor, editor }) : row.setup;
      sections.push({
        key: 'players',
        title: 'Players',
        render: () => (
          <PlayersSection
            setup={setup}
            people={people}
            descriptor={descriptor}
            editor={editor}
            name={item.uid}
            onChange={(next) => onRowChange(item.uid, { setup: next })}
            candidates={candidates}
            known={known}
            onAddPerson={onCommands && plannedDate ? (entry) => addPerson(item.uid, setup, entry) : undefined}
          />
        ),
      });
    }
    return sections;
  }, [program, descriptors, editors, people, known, candidates, addPerson, checkRule, onRowChange, onCommands, plannedDate]);

  return { indicatorsFor, paramSectionsFor };
}

export function LessonAssignments({input, date, people, onSave}) {
  const [app, lesson, presenter, ...helpers] = input.split('/');
  const options = people.filter(p => p.person).map(({person,display}) => {
    const id = person.kind === 'guest' ? 'guest:' + person.id : person.id;
    return <option key={id} value={id}>{display.name}</option>;
  });
  const [selected, setSelected] = useState(presenter || '');
  const [help, setHelp] = useState(helpers);
  return <div>
    <label>Presenter for {date}
      <select value={selected} onChange={event => setSelected(event.target.value)}>
        <option value="">Choose a presenter</option>
        {options}
      </select>
    </label>
    <label>Helpers
      <select multiple value={help} onChange={event => setHelp(Array.from(event.target.selectedOptions, option => option.value))}>
        {options}
      </select>
    </label>
    <button type="button" disabled={!selected}
      onClick={() => onSave([app, lesson, selected, ...help.filter(id => id !== selected)].join('/'))}>
      Assign for this meeting only
    </button>
  </div>;
}
