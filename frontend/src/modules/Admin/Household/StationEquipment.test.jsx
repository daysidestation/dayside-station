import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: api }));
import { StationEquipment } from './StationEquipment.jsx';

const PATH = '/api/v1/admin/household/hardware-names';
const RECEIVER = 'usb:0fcf:1009:0a1b2c3d4e5f';
const item = extra => ({ key: RECEIVER, name: null, label: 'Receiver A', kind: 'ant-receiver', location: 'Shelf hub, port 3', connected: true, ...extra });
let stations;
beforeEach(() => {
  stations = [{ host: 'den-tv', online: true, equipment: [item(), item({ key: 'usb:1a2b:3c4d', label: 'USB camera', kind: 'video-input', location: null }),
    item({ key: 'display:HDMI-A-1', name: 'Projector', label: 'HDMI-A-1', kind: 'display-output', connected: false, location: null })] }];
  // The station answers in its own order: what has no name first.
  api.mockImplementation(async (path, body, method) => {
    if (method === 'PUT') {
      stations = stations.map(station => ({ ...station, equipment: station.equipment.map(row => (row.key === body.key ? { ...row, name: body.name || null } : row))
        .sort((a, b) => Boolean(a.name) - Boolean(b.name)) }));
    }
    return { stations };
  });
});
afterEach(() => { cleanup(); api.mockReset(); });

const writes = () => api.mock.calls.filter(([, , method]) => method === 'PUT').map(([path, body]) => [path, body]);
async function show() {
  render(<MantineProvider><StationEquipment names={{ 'den-tv': 'Den TV' }} /></MantineProvider>);
  fireEvent.click(await screen.findByText('Station equipment'));
  return within(screen.getByRole('region', { name: 'Den TV' }));
}
const press = name => fireEvent.click(screen.getByRole('button', { name }));
const order = station => station.getAllByRole('row').slice(1).map(row => row.querySelector('.devices__name')?.textContent);

it('lists what has no name first and says how many there are', async () => {
  const station = await show();
  expect(screen.getByText('3 pieces, 2 without a name')).toBeVisible();
  expect(order(station)).toEqual(['Receiver A', 'USB camera', 'Projector']);
  expect(station.getByText('ANT+ receiver')).toBeVisible();
  expect(station.getByText('Not connected')).toBeVisible();
  expect(document.body.textContent).not.toContain('0fcf');
});

it('saves a trimmed name, shows it and leaves the row where it was', async () => {
  const station = await show();
  press('Name Receiver A');
  fireEvent.change(screen.getByLabelText('Name for Receiver A'), { target: { value: '  North receiver ' } });
  press('Save');
  expect(await station.findByText('North receiver')).toBeVisible();
  expect(writes()).toEqual([[PATH, { host: 'den-tv', key: RECEIVER, name: 'North receiver' }]]);
  expect(order(station)).toEqual(['North receiver', 'USB camera', 'Projector']);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Rename North receiver' })).toHaveFocus());
});

it('takes a name away', async () => {
  const station = await show();
  press('Rename Projector');
  press('Remove name');
  expect(await station.findByRole('button', { name: 'Name HDMI-A-1' })).toBeVisible();
  expect(writes()).toEqual([[PATH, { host: 'den-tv', key: 'display:HDMI-A-1', name: '' }]]);
});

it('keeps the draft and says why when the name is refused, and sends nothing on Escape', async () => {
  await show();
  press('Name Receiver A');
  const field = screen.getByLabelText('Name for Receiver A');
  fireEvent.change(field, { target: { value: 'North receiver' } });
  api.mockRejectedValueOnce(Object.assign(new Error('409'), { status: 409, body: { error: 'The names file is damaged' } }));
  press('Save');
  expect(await screen.findByText('The names file is damaged')).toBeVisible();
  expect(field).toHaveValue('North receiver');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled());
  const sent = writes().length;
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(screen.getByRole('button', { name: 'Name Receiver A' })).toBeVisible();
  expect(writes()).toHaveLength(sent);
});

it('says when a station is not in touch and still takes a name', async () => {
  stations = [{ ...stations[0], online: false, equipment: [item({ connected: null })] }];
  const station = await show();
  expect(station.getByText('Not in touch now. This is what it last reported.')).toBeVisible();
  expect(station.queryByText('Not connected')).toBeNull();
  expect(screen.getByRole('button', { name: 'Name Receiver A' })).toBeEnabled();
});

it('shows a device that no station has once, and renames it without a station', async () => {
  stations = [...stations, { host: null, online: false, equipment: [item({ key: 'usb:0fcf:1008:aaaabbbbcccc', keyBasis: 'id', name: 'Spare receiver', label: 'New device', kind: null, location: null, connected: false })] }];
  await show();
  const group = within(screen.getByRole('region', { name: 'Not seen on any station' }));
  expect(group.getByText('Not connected')).toBeVisible();
  expect(group.queryByText(/Not in touch/)).toBeNull();
  press('Rename Spare receiver');
  press('Remove name');
  await waitFor(() => expect(writes()).toEqual([[PATH, { host: null, key: 'usb:0fcf:1008:aaaabbbbcccc', name: '' }]]));
});

it.each([['place', 'This name belongs to the port.'], ['model', 'This name is for this machine only. Any device of the same model here gets it.'], ['id', null]])(
  'says while naming what a name with a %s key belongs to', async (keyBasis, words) => {
    stations = [{ ...stations[0], equipment: [item({ keyBasis })] }];
    await show();
    expect(screen.queryByText(/^This name/)).toBeNull();
    press('Name Receiver A');
    expect(screen.queryByText(/^This name/)?.textContent ?? null).toBe(words);
    if (words) expect(screen.getByLabelText('Name for Receiver A')).toHaveAccessibleDescription(words);
  });

it('shows nothing for a household whose stations report no equipment, and says when it cannot tell', async () => {
  stations = [];
  const { unmount } = render(<MantineProvider><StationEquipment names={{}} /></MantineProvider>);
  await waitFor(() => expect(api).toHaveBeenCalled());
  expect(screen.queryByText('Station equipment')).toBeNull();
  unmount();
  api.mockRejectedValue(new Error('offline'));
  render(<MantineProvider><StationEquipment names={{}} /></MantineProvider>);
  expect(await screen.findByText('Not available')).toBeVisible();
});

it('retries an unavailable station and removes its equipment on refusal', async () => {
  api.mockRejectedValueOnce(new Error('offline'));
  render(<MantineProvider><StationEquipment names={{}} /></MantineProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  fireEvent.click(await screen.findByText('Station equipment'));
  expect(await screen.findByText('Receiver A')).toBeVisible();
  api.mockRejectedValueOnce(Object.assign(new Error('denied'), { status: 403 }));
  fireEvent(document, new Event('visibilitychange'));
  await waitFor(() => expect(screen.queryByText('Receiver A')).toBeNull());
});

it('keeps a populated fold on refresh failure with one title and a working Retry', async () => {
  const station = await show();
  api.mockRejectedValueOnce(Object.assign(new Error('offline'), { status: 503 }));
  fireEvent(document, new Event('visibilitychange'));
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(screen.getAllByText('Station equipment')).toHaveLength(1);
  expect(station.getByText('Receiver A')).toBeVisible();
  fireEvent.click(retry);
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull());
  expect(station.getByText('Receiver A')).toBeVisible();
});
