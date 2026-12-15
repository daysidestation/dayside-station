import React, { useEffect, useRef, useState } from 'react';
import {
  ActionIcon, Autocomplete, Button, Menu, Select, Switch, Text, TextInput, VisuallyHidden,
} from '@mantine/core';
import {
  IconBarcode, IconDotsVertical, IconMicrophone, IconNfc, IconPlus, IconToggleRight, IconTrash,
} from '@tabler/icons-react';
import { ActionMenu } from '../../../lib/ui/ActionMenu.jsx';
import { InlineName } from './BridgeCells.jsx';
import { entityId, triggerKey } from './haBridgeModel.js';

const TYPE_ICONS = { nfc: IconNfc, state: IconToggleRight, barcode: IconBarcode, voice: IconMicrophone };
const TYPE_LABELS = { nfc: 'NFC tag', state: 'State', barcode: 'Barcode', voice: 'Voice' };
const MANUAL_TYPES = ['barcode', 'voice', 'nfc', 'state'].map(value => ({ value, label: TYPE_LABELS[value] }));
/** How long a row already listed stays marked after someone tries to add it again. */
const FLASH_MS = 2000;

function entityHint(entry, name) {
  const ids = [];
  if (entry?.inbound) ids.push(entityId('button', name));
  if (entry?.outbound) ids.push(entityId('event', name));
  return ids.length ? ids.join('  ·  ') : null;
}

function RowMenu({ row, onRemove }) {
  const trigger = (
    <ActionIcon variant="subtle" size="sm" color="gray" aria-label={`Actions for ${row.label}`}>
      <IconDotsVertical size={14} />
    </ActionIcon>
  );
  return (
    <ActionMenu position="bottom-end" trigger={trigger}>
      <Menu.Item color="red" leftSection={<IconTrash size={14} />} onClick={() => onRemove(row)}>
        Remove
      </Menu.Item>
    </ActionMenu>
  );
}

const prefersReducedMotion = () => (
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
);

/** `flash` is a number that changes on each repeat add, so the row is pointed at every time. */
function TriggerRow({ row, flash, onDirection, onRename, onRemove }) {
  const ref = useRef(null);
  const on = Boolean(row.entry);
  const Icon = TYPE_ICONS[row.type] ?? IconNfc;
  const typeLabel = TYPE_LABELS[row.type] ?? row.type;

  useEffect(() => {
    if (!flash) return;
    const behavior = prefersReducedMotion() ? 'auto' : 'smooth';
    ref.current?.scrollIntoView?.({ block: 'nearest', behavior });
  }, [flash]);

  const classes = ['ha-bridge__row', !on && 'ha-bridge__row--off', flash && 'ha-bridge__row--flash'];
  return (
    <div
      ref={ref}
      className={classes.filter(Boolean).join(' ')}
      data-testid={`trigger-row-${row.key}`}
    >
      <div className="col-icon" title={typeLabel}>
        <Icon size={16} aria-hidden="true" />
        <VisuallyHidden>{typeLabel}</VisuallyHidden>
      </div>
      <div className="col-subject ha-bridge__subject">
        <Text size="sm" truncate>{row.label}</Text>
        {row.manual && <Text size="xs" c="dimmed" truncate>{typeLabel}</Text>}
      </div>
      <div className="col-name">
        {on && (
          <InlineName
            value={row.entry.name}
            rowLabel={row.label}
            hint={entityHint(row.entry, row.entry.name)}
            onCommit={next => onRename(row, next)}
          />
        )}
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
        {row.manual && <RowMenu row={row} onRemove={onRemove} />}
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
      <Select
        size="xs"
        w={120}
        aria-label="Trigger type"
        data={MANUAL_TYPES}
        value={type}
        onChange={next => setType(next ?? 'barcode')}
        allowDeselect={false}
      />
      <Autocomplete
        size="xs"
        w={160}
        aria-label="Location"
        placeholder="Location"
        data={locations}
        value={location}
        onChange={setLocation}
      />
      <TextInput
        size="xs"
        className="ha-bridge__grow"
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
 * "Event to HA" sends each firing to Home Assistant as an event. A trigger
 * that is off has no name yet: it gets its default when first turned on.
 */
export default function ExposureTriggersTable({ groups, change }) {
  const [adding, setAdding] = useState(false);
  const [flash, setFlash] = useState(null); // {key, nonce}
  const same = row => trigger => triggerKey(trigger) === row.key;

  useEffect(() => {
    if (!flash) return undefined;
    const timer = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);

  const onDirection = (row, direction, value) => change((current) => {
    const existing = current.triggers.find(same(row));
    if (!existing) {
      const entry = {
        location: row.location,
        type: row.type,
        value: row.value,
        name: row.defaultName,
        inbound: false,
        outbound: false,
      };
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
  const onRemove = row => change(current => ({
    ...current,
    triggers: current.triggers.filter(trigger => !same(row)(trigger)),
  }));
  const onAdd = ({ type, location, value }) => {
    const key = triggerKey({ location, type, value });
    setAdding(false);
    if (groups.some(group => group.rows.some(row => row.key === key))) {
      setFlash(previous => ({ key, nonce: (previous?.nonce ?? 0) + 1 }));
      return;
    }
    const entry = { location, type, value, name: value, inbound: false, outbound: true };
    change(current => ({ ...current, triggers: [...current.triggers, entry] }));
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
          <div className="ha-bridge__group">
            <Text size="sm" fw={600}>{group.label}</Text>
          </div>
          <div className="ha-bridge__rows">
            {group.rows.map(row => (
              <TriggerRow
                key={row.key}
                row={row}
                flash={row.key === flash?.key ? flash.nonce : 0}
                onDirection={onDirection}
                onRename={onRename}
                onRemove={onRemove}
              />
            ))}
          </div>
        </React.Fragment>
      ))}
      {!groups.length && !adding && (
        <Text size="sm" c="dimmed" p={8}>No NFC tags or states are configured.</Text>
      )}
      {adding ? (
        <AddTriggerRow locations={locations} onAdd={onAdd} onCancel={() => setAdding(false)} />
      ) : (
        <div className="ha-bridge__add-row">
          <Button
            size="compact-xs"
            variant="subtle"
            color="gray"
            leftSection={<IconPlus size={14} />}
            onClick={() => setAdding(true)}
          >
            Add a barcode or voice trigger
          </Button>
        </div>
      )}
    </div>
  );
}
