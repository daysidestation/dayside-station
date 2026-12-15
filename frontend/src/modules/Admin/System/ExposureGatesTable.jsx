import React, { useState } from 'react';
import { ActionIcon, Button, Switch, Text } from '@mantine/core';
import { IconChevronDown, IconChevronRight, IconUsersPlus } from '@tabler/icons-react';
import { InlineName, SubjectAvatar } from './BridgeCells.jsx';
import { entityId, sameSubject } from './haBridgeModel.js';

function GateRow({ group, row, ready, onToggle, onRename }) {
  const on = Boolean(row.entry);
  const name = row.entry?.name ?? row.defaultName;
  return (
    <div className={`ha-bridge__row${on ? '' : ' ha-bridge__row--off'}`} data-testid={`gate-row-${row.key}`}>
      <div className="col-switch">
        <Switch
          size="xs"
          checked={on}
          disabled={!ready}
          onChange={() => onToggle(group, row)}
          aria-label={`Show ${group.label} for ${row.subjectName}`}
        />
      </div>
      <div className="col-subject ha-bridge__subject">
        <SubjectAvatar subject={row.subject} name={row.subjectName} />
        <Text size="sm" truncate>{row.subjectName}</Text>
      </div>
      <div className="col-name">
        <InlineName
          value={name}
          rowLabel={`${group.label} for ${row.subjectName}`}
          disabled={!on}
          hint={entityId('binary_sensor', name)}
          onCommit={next => onRename(row, next)}
        />
      </div>
    </div>
  );
}

function GateHeader({ group, open, ready, onOpen, onAddLearners }) {
  const learnersOff = group.rows.filter(row => row.subject.kind === 'learner' && !row.entry);
  const canAddLearners = group.inPolicy && group.subjectKinds.includes('learner') && learnersOff.length > 0;
  const Chevron = open ? IconChevronDown : IconChevronRight;
  return (
    <div className="ha-bridge__group">
      <ActionIcon
        variant="subtle"
        color="gray"
        size="sm"
        aria-expanded={open}
        aria-label={`${open ? 'Hide' : 'Show'} subjects for ${group.label}`}
        onClick={() => onOpen(!open)}
      >
        <Chevron size={14} aria-hidden="true" />
      </ActionIcon>
      <Text size="sm" fw={600}>{group.label}</Text>
      {group.area && <Text size="xs" c="dimmed">{group.area}</Text>}
      {!group.inPolicy && <Text size="xs" c="yellow">Not in the state gates policy</Text>}
      <div className="ha-bridge__group-actions">
        {canAddLearners && (
          <Button
            size="compact-xs"
            variant="subtle"
            color="gray"
            disabled={!ready}
            leftSection={<IconUsersPlus size={14} />}
            aria-label={`Add ${group.label} for each learner`}
            onClick={() => onAddLearners(group, learnersOff)}
          >
            Add for each learner
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * State gates as read-only sensors: a group per gate, a row per subject it
 * applies to. The switch exposes that gate for that subject. A gate nobody
 * uses folds to its header line; a gate in use stays open. Until the
 * learners' names are known (`ready`) nothing can be turned on, so no
 * default name is built from an id.
 */
export default function ExposureGatesTable({ groups, change, ready = true }) {
  const [opened, setOpened] = useState({});
  const isOpen = group => opened[group.gateId] ?? group.rows.some(row => row.entry);
  const keepOpen = group => setOpened(current => ({ ...current, [group.gateId]: true }));

  const matches = row => gate => gate.id === row.gateId && sameSubject(gate.subject, row.subject);
  const entryFor = row => ({ id: row.gateId, subject: row.subject, name: row.defaultName });

  const onToggle = (group, row) => {
    keepOpen(group);
    // Decided from the exposure as it is when the change applies, not as last rendered.
    change((current) => {
      const exposed = current.gates.some(matches(row));
      return {
        ...current,
        gates: exposed
          ? current.gates.filter(gate => !matches(row)(gate))
          : [...current.gates, entryFor(row)],
      };
    });
  };
  const onRename = (row, name) => change(current => ({
    ...current,
    gates: current.gates.map(gate => (matches(row)(gate) ? { ...gate, name } : gate)),
  }));
  const onAddLearners = (group, rows) => {
    keepOpen(group);
    change((current) => {
      const missing = rows.filter(row => !current.gates.some(matches(row)));
      return { ...current, gates: [...current.gates, ...missing.map(entryFor)] };
    });
  };

  if (!groups.length) {
    return <Text size="sm" c="dimmed" px={8}>No state gates are defined yet.</Text>;
  }
  return (
    <div className="ha-bridge__table" role="group" aria-label="State gates">
      <div className="ha-bridge__head">
        <div className="col-switch" />
        <div className="col-subject"><Text size="xs" fw={600} c="dimmed">For</Text></div>
        <div className="col-name"><Text size="xs" fw={600} c="dimmed">Name in Home Assistant</Text></div>
      </div>
      {groups.map((group) => {
        const open = isOpen(group);
        return (
          <React.Fragment key={group.gateId}>
            <GateHeader
              group={group}
              open={open}
              ready={ready}
              onOpen={value => setOpened(current => ({ ...current, [group.gateId]: value }))}
              onAddLearners={onAddLearners}
            />
            {open && (
              <div className="ha-bridge__rows">
                {group.rows.map(row => (
                  <GateRow
                    key={row.key}
                    group={group}
                    row={row}
                    ready={ready}
                    onToggle={onToggle}
                    onRename={onRename}
                  />
                ))}
              </div>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}
