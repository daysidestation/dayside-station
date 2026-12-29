import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Table, TextInput } from '@mantine/core';
import { DaysideAPI } from '../../../lib/api.mjs';
import { createAppLogger } from '@/lib/ui';
import { useRefreshableRead } from '../../../lib/hooks/useRefreshableRead.js';
import { useVisibleRefresh } from '../../../lib/hooks/useVisibleRefresh.js';
import { FoldedSection } from './DeviceRows.jsx';

const PATH = '/api/v1/admin/household/hardware-names';
const POLL_MS = 15_000;
const MAX = 64;
const logger = createAppLogger('admin').child('station-equipment');

const KINDS = {
  'ant-receiver': 'ANT+ receiver', usb: 'USB device', hub: 'USB hub', controller: 'USB controller', 'display-output': 'Screen',
  'video-input': 'Camera', 'audio-input': 'Microphone', 'audio-output': 'Speaker', serial: 'Serial adapter',
};
const kindText = kind => (Object.hasOwn(KINDS, kind ?? '') && KINDS[kind]) || (kind ? kind.charAt(0).toUpperCase() + kind.slice(1).replaceAll('-', ' ') : '');
// What a name belongs to, when that is not the device itself.
const BELONGS = {
  place: 'This name belongs to the port.',
  model: 'This name is for this machine only. Any device of the same model here gets it.',
};
const count = (n, words) => (n === 0 ? null : `${n} ${words}`);

/** What is attached to each station. A failed refresh keeps the last answer; a save's answer replaces it. */
function useEquipment() {
  const [state, setState] = useState({ stations: null, failed: false });
  const writing = useRef(false);
  const read = useCallback(async (isCurrent, signal) => {
    try {
      const { stations = [] } = await DaysideAPI(PATH, {}, 'GET', { signal });
      // A name saved after this read began is newer than what it brings.
      if (isCurrent() && !writing.current) setState({ stations, failed: false });
    } catch (error) {
      if (!isCurrent()) return;
      logger.warn('read.failed', { error: error.message });
      setState(previous => ({ ...previous, failed: true }));
    }
  }, []);
  const { reload, poll, cancel } = useRefreshableRead(read);
  useEffect(() => { reload(); }, [reload]);
  useVisibleRefresh({ intervalMs: POLL_MS, reload, poll });

  const rename = useCallback(async (host, key, name) => {
    writing.current = true;
    cancel();
    try {
      const { stations } = await DaysideAPI(PATH, { host, key, name }, 'PUT');
      setState({ stations, failed: false });
    } finally {
      writing.current = false;
    }
  }, [cancel]);
  return { ...state, rename };
}

/** The station puts what has no name first. A row then keeps its place, so naming one does not move the next. */
function useSteadyOrder(rows) {
  const places = useRef(new Map());
  for (const { key } of rows) if (!places.current.has(key)) places.current.set(key, places.current.size);
  return [...rows].sort((a, b) => places.current.get(a.key) - places.current.get(b.key));
}

function NameCell({ row, onRename }) {
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const button = useRef(null);
  const wasEditing = useRef(false);
  const editing = draft !== null;
  const shown = row.name ?? row.label;
  const hint = Object.hasOwn(BELONGS, row.keyBasis ?? '') ? BELONGS[row.keyBasis] : null;

  useEffect(() => {
    if (wasEditing.current && !editing) button.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  const close = () => { setDraft(null); setError(null); };
  const save = async (name) => {
    if (saving) return;
    if (name === (row.name ?? '')) { close(); return; }
    setSaving(true);
    setError(null);
    try {
      await onRename(name);
      close();
    } catch (failure) {
      logger.warn('rename.failed', { status: failure.status ?? null });
      setError(failure.body?.error ?? 'The name was not saved. Try again.');
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return <>
      <Table.Td>
        <span className="devices__name">{shown}</span>
        {row.name && row.name !== row.label && <small> {row.label}</small>}
      </Table.Td>
      <Table.Td>
        <Button ref={button} size="compact-sm" variant="subtle" aria-label={`${row.name ? 'Rename' : 'Name'} ${shown}`}
          onClick={() => setDraft(row.name ?? '')}>{row.name ? 'Rename' : 'Name'}</Button>
      </Table.Td>
    </>;
  }
  return (
    <Table.Td colSpan={2}>
      <form className="devices__rename" onSubmit={event => { event.preventDefault(); save(draft.trim()); }}
        onKeyDown={event => { if (event.key === 'Escape' && !saving) close(); }}>
        <TextInput size="xs" w="14rem" aria-label={`Name for ${row.label}`} placeholder={row.label} autoFocus autoComplete="off" maxLength={MAX}
          description={hint} inputWrapperOrder={['input', 'description', 'error']}
          value={draft} error={error} readOnly={saving} onChange={event => { setDraft(event.currentTarget.value); setError(null); }} />
        <Button type="submit" size="xs" loading={saving}>Save</Button>
        {row.name && <Button size="xs" variant="subtle" disabled={saving} onClick={() => save('')}>Remove name</Button>}
        <Button size="xs" variant="subtle" color="gray" disabled={saving} onClick={close}>Cancel</Button>
      </form>
    </Table.Td>
  );
}

function Station({ station, title, onRename }) {
  const rows = useSteadyOrder(station.equipment);
  return (
    <section aria-label={title}>
      <h3>{title}{station.host !== null && !station.online && <small>Not in touch now. This is what it last reported.</small>}</h3>
      <Table.ScrollContainer minWidth={480}>
        <Table>
          <Table.Thead><Table.Tr><Table.Th colSpan={2}>Name</Table.Th><Table.Th>Kind</Table.Th><Table.Th>Where</Table.Th></Table.Tr></Table.Thead>
          <Table.Tbody>
            {rows.map(row => (
              <Table.Tr key={row.key}>
                <NameCell row={row} onRename={name => onRename(station.host, row.key, name)} />
                <Table.Td>{kindText(row.kind)}</Table.Td>
                <Table.Td>{row.connected === false ? (row.location ? `${row.location}, not connected` : 'Not connected') : row.location}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </section>
  );
}

/** The equipment attached to each station, and what the household calls it. The station shows a new name by itself. */
export function StationEquipment({ names }) {
  const { stations, failed, rename } = useEquipment();
  if (!stations?.length) return failed && !stations ? <FoldedSection title="Station equipment" line="Not available" /> : null;
  const all = stations.flatMap(station => station.equipment);
  const line = [`${all.length} ${all.length === 1 ? 'piece' : 'pieces'}`, count(all.filter(row => !row.name).length, 'without a name')].filter(Boolean).join(', ');
  return (
    <FoldedSection title="Station equipment" line={line}>
      <div className="devices__equipment">
        {stations.map(station => <Station key={station.host ?? ''} station={station} onRename={rename}
          title={station.host === null ? 'Not seen on any station' : names[station.host] ?? station.host} />)}
      </div>
    </FoldedSection>
  );
}
