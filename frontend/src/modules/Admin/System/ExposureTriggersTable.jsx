import React, { useState } from 'react';
import { ActionIcon, Autocomplete, Button, Menu, Select, Switch, Text, TextInput } from '@mantine/core';
import {
  IconBarcode, IconDotsVertical, IconMicrophone, IconNfc, IconPlus, IconToggleRight, IconTrash,
} from '@tabler/icons-react';
import { ActionMenu } from '../../../lib/ui/ActionMenu.jsx';
import { InlineName } from './BridgeCells.jsx';
import { entityId, triggerKey } from './haBridgeModel.js';

const TYPE_ICONS = { nfc: IconNfc, state: IconToggleRight, barcode: IconBarcode, voice: IconMicrophone };
const TYPE_LABELS = { nfc: 'NFC tag', state: 'State', barcode: 'Barcode', voice: 'Voice' };
const MANUAL_TYPES = ['barcode', 'voice', 'nfc', 'state'].map(value => ({ value, label: TYPE_LABELS[value] }));

function entityHint(entry, name) {
  const ids = [];
  if (entry?.inbound) ids.push(entityId('button', name));
  if (entry?.outbound) ids.push(entityId('event', name));
  return ids.length ? ids.join('  ·  ') : null;
}

function TriggerRow({ row, onDirection, onRename, onRemove }) {
  const on = Boolean(row.entry);
  const name = row.entry?.name ?? row.defaultName;
  const Icon = TYPE_ICONS[row.type] ?? IconNfc;
  return (
    <div className={`ha-bridge__row${on ? '' : ' ha-bridge__row--off'}`} data-testid={`trigger-row-${row.key}`}>
      <div className="col-icon" title={TYPE_LABELS[row.type] ?? row.type}><Icon size={16} aria-hidden="true" /></div>
      <div className="col-subject ha-bridge__subject">
        <Text size="sm" truncate>{row.label}</Text>
        {row.manual && <Text size="xs" c="dimmed" truncate>{TYPE_LABELS[row.type] ?? row.type}</Text>}
      </div>
      <div className="col-name">
        <InlineName value={name} disabled={!on} hint={entityHint(row.entry, name)} onCommit={next => onRename(row, next)} />
      </div>
      <div className="col-direction">
        <Switch
          size="xs"
          checked={row.entry?.inbound === true}
          onChange={event => onDirection(row, 'inbound', event.currentTarget.checked)}
          aria-label={`Home Assistant can press ${row.label}`}
        />
      </div>
      <div className="col-direction">
        <Switch
          size="xs"
          checked={row.entry?.outbound === true}
          onChange={event => onDirection(row, 'outbound', event.currentTarget.checked)}
          aria-label={`${row.label} sends events to Home Assistant`}
        />
      </div>
      <div className="col-menu">
        {row.manual && (
          <ActionMenu position="bottom-end" trigger={(
            <ActionIcon variant="subtle" size="sm" color="gray" aria-label={`Actions for ${row.label}`}>
              <IconDotsVertical size={14} />
            </ActionIcon>
          )}>
            <Menu.Item color="red" leftSection={<IconTrash size={14} />} onClick={() => onRemove(row)}>Remove</Menu.Item>
          </ActionMenu>
        )}
      </div>
    </div>
  );
}

/** Barcode and voice values cannot be listed, so they are typed in. */
function AddTriggerRow({ locations, onAdd, onCancel }) {
  const [type, setType] = useState('barcode');
  const [location, setLocation] = useState('');
  const [value, setValue] = useState('');
  const ready = location.trim() && value.trim();
  const add = () => {
    if (!ready) return;
    onAdd({ type, location: location.trim(), value: value.trim() });
  };
  return (
    <div className="ha-bridge__add-row">
      <Select size="xs" w={120} aria-label="Trigger type" data={MANUAL_TYPES} value={type} onChange={next => setType(next ?? 'barcode')} allowDeselect={false} />
      <Autocomplete size="xs" w={160} aria-label="Location" placeholder="Location" data={locations} value={location} onChange={setLocation} />
      <TextInput
        size="xs"
        style={{ flex: 1 }}
        aria-label="Value"
        placeholder={type === 'voice' ? 'Spoken keyword' : 'Value'}
        value={value}
        onChange={event => setValue(event.currentTarget.value)}
        onKeyDown={event => event.key === 'Enter' && add()}
      />
      <Button size="compact-sm" disabled={!ready} onClick={add}>Add</Button>
      <Button size="compact-sm" variant="subtle" color="gray" onClick={onCancel}>Cancel</Button>
    </div>
  );
}

/**
 * Triggers by location. "Press from HA" makes a button in Home Assistant;
 * "Event to HA" sends each firing to Home Assistant as an event.
 */
export default function ExposureTriggersTable({ groups, change }) {
  const [adding, setAdding] = useState(false);
  const same = row => trigger => triggerKey(trigger) === row.key;

  const onDirection = (row, direction, value) => change((current) => {
    const existing = current.triggers.find(same(row));
    if (!existing) {
      const entry = { location: row.location, type: row.type, value: row.value, name: row.defaultName, inbound: false, outbound: false };
      return { ...current, triggers: [...current.triggers, { ...entry, [direction]: value }] };
    }
    const next = { ...existing, [direction]: value };
    const keep = next.inbound || next.outbound || row.manual;
    return {
      ...current,
      triggers: keep
        ? current.triggers.map(trigger => (same(row)(trigger) ? next : trigger))
        : current.triggers.filter(trigger => !same(row)(trigger)),
    };
  });
  const onRename = (row, name) => change(current => ({
    ...current,
    triggers: current.triggers.map(trigger => (same(row)(trigger) ? { ...trigger, name } : trigger)),
  }));
  const onRemove = row => change(current => ({ ...current, triggers: current.triggers.filter(trigger => !same(row)(trigger)) }));
  const onAdd = ({ type, location, value }) => {
    change(current => ({
      ...current,
      triggers: [...current.triggers, { location, type, value, name: value, inbound: false, outbound: true }],
    }));
    setAdding(false);
  };

  const locations = groups.map(group => group.location);
  return (
    <div className="ha-bridge__table" role="group" aria-label="Triggers">
      <div className="ha-bridge__head">
        <div className="col-icon" />
        <div className="col-subject"><Text size="xs" fw={600} c="dimmed">Trigger</Text></div>
        <div className="col-name"><Text size="xs" fw={600} c="dimmed">Name in Home Assistant</Text></div>
        <div className="col-direction"><Text size="xs" fw={600} c="dimmed">Press from HA</Text></div>
        <div className="col-direction"><Text size="xs" fw={600} c="dimmed">Event to HA</Text></div>
        <div className="col-menu" />
      </div>
      {groups.map(group => (
        <React.Fragment key={group.location}>
          <div className="ha-bridge__group"><Text size="sm" fw={600}>{group.label}</Text></div>
          {group.rows.map(row => (
            <TriggerRow key={row.key} row={row} onDirection={onDirection} onRename={onRename} onRemove={onRemove} />
          ))}
        </React.Fragment>
      ))}
      {!groups.length && !adding && <Text size="sm" c="dimmed" p={8}>No NFC tags or states are configured.</Text>}
      {adding ? (
        <AddTriggerRow locations={locations} onAdd={onAdd} onCancel={() => setAdding(false)} />
      ) : (
        <div className="ha-bridge__add-row">
          <Button size="compact-xs" variant="subtle" color="gray" leftSection={<IconPlus size={14} />} onClick={() => setAdding(true)}>
            Add a barcode or voice trigger
          </Button>
        </div>
      )}
    </div>
  );
}
