import React from 'react';
import { Button, Switch, Text } from '@mantine/core';
import { IconUsersPlus } from '@tabler/icons-react';
import { InlineName, SubjectAvatar } from './BridgeCells.jsx';
import { entityId, sameSubject } from './haBridgeModel.js';

function GateRow({ group, row, onToggle, onRename }) {
  const on = Boolean(row.entry);
  const name = row.entry?.name ?? row.defaultName;
  return (
    <div className={`ha-bridge__row${on ? '' : ' ha-bridge__row--off'}`} data-testid={`gate-row-${row.key}`}>
      <div className="col-switch">
        <Switch
          size="xs"
          checked={on}
          onChange={() => onToggle(row)}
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
          disabled={!on}
          hint={entityId('binary_sensor', name)}
          onCommit={next => onRename(row, next)}
        />
      </div>
    </div>
  );
}

function GateGroup({ group, onToggle, onRename, onAddLearners }) {
  const learnersOff = group.rows.filter(row => row.subject.kind === 'learner' && !row.entry);
  return (
    <>
      <div className="ha-bridge__group">
        <Text size="sm" fw={600}>{group.label}</Text>
        {group.area && <Text size="xs" c="dimmed">{group.area}</Text>}
        {!group.inPolicy && <Text size="xs" c="yellow">Not in the state gates policy</Text>}
        <div className="ha-bridge__group-actions">
          {group.inPolicy && group.subjectKinds.includes('learner') && learnersOff.length > 0 && (
            <Button
              size="compact-xs"
              variant="subtle"
              color="gray"
              leftSection={<IconUsersPlus size={14} />}
              aria-label={`Add ${group.label} for each learner`}
              onClick={() => onAddLearners(learnersOff)}
            >
              Add for each learner
            </Button>
          )}
        </div>
      </div>
      {group.rows.map(row => (
        <GateRow key={row.key} group={group} row={row} onToggle={onToggle} onRename={onRename} />
      ))}
    </>
  );
}

/**
 * State gates as read-only sensors: a group per gate, a row per subject it
 * applies to. The switch exposes that gate for that subject.
 */
export default function ExposureGatesTable({ groups, change }) {
  const matches = row => gate => gate.id === row.gateId && sameSubject(gate.subject, row.subject);
  const entryFor = row => ({ id: row.gateId, subject: row.subject, name: row.defaultName });

  const onToggle = row => change(current => ({
    ...current,
    gates: row.entry
      ? current.gates.filter(gate => !matches(row)(gate))
      : [...current.gates, entryFor(row)],
  }));
  const onRename = (row, name) => change(current => ({
    ...current,
    gates: current.gates.map(gate => (matches(row)(gate) ? { ...gate, name } : gate)),
  }));
  const onAddLearners = rows => change(current => ({
    ...current,
    gates: [...current.gates, ...rows.map(entryFor)],
  }));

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
      {groups.map(group => (
        <GateGroup key={group.gateId} group={group} onToggle={onToggle} onRename={onRename} onAddLearners={onAddLearners} />
      ))}
    </div>
  );
}
