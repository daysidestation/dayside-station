import React from 'react';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import WatchlistWorkspace from './WatchlistWorkspace.jsx';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import { editSchedule } from './watchlistSchedule.js';

vi.mock('../../../../frontend/src/lib/api.mjs', async original => ({ ...await original(), DaysideAPI: vi.fn() }));
vi.mock('../../../../frontend/src/modules/Admin/shared/YamlEditor.jsx', () => ({
  default: ({ value, onChange }) => <textarea aria-label="YAML" value={value} onChange={e => onChange(e.target.value)} />,
}));

const yaml = [
  'title: Readings',
  'metadata:',
  '  namespace: family',
  '  versions: {nt: [nirv, nrsv]}',
  'sections:',
  '  - items:',
  '      # Keep this comment',
  '      - {uid: a, title: Luke 1, wait_until: 2027-01-01, skip_after: 2027-01-07, custom: yes}',
  '      - {uid: b, title: John 1, wait_until: 2027-01-08, skip_after: 2027-01-14}',
  '      - {uid: c, title: Mark 1, wait_until: 2027-01-08, skip_after: 2027-01-14}',
  '  - items:',
  '      - {uid: d, title: Luke 2, wait_until: 2027-01-15, skip_after: 2027-01-21}',
  '',
].join('\n');

function response(body, revision) {
  const { title, metadata, sections } = parse(body.yaml);
  const items = sections.flatMap(({ items }, sectionIndex) => items.map(item => ({
    ...item, sectionIndex, waitUntil: item.wait_until, skipAfter: item.skip_after, status: item.hold ? 'held' : 'current',
  })));
  return { yaml: body.yaml, revision, schedule: {
    ...metadata, title, items, today: body.date || '2027-01-10', eligible: true, queue: [],
  } };
}

beforeEach(() => {
  DaysideAPI.mockReset().mockImplementation(async (path, body, method) =>
    response(method === 'GET' ? { yaml } : body, method === 'PUT' ? 'two' : 'one'));
});

function open() {
  render(<MantineProvider env="test"><MemoryRouter>
    <WatchlistWorkspace name="family">{() => <div>List mode</div>}</WatchlistWorkspace>
  </MemoryRouter></MantineProvider>);
}
const click = async name => fireEvent.click(await screen.findByText(name));
const writes = () => DaysideAPI.mock.calls.filter(call => call[2] === 'PUT');

it('moves the UID and its settings with the dates only within its own section', () => {
  const updated = editSchedule(yaml, { uid: 'a', start: '2027-01-08', end: '2027-01-14', target: 'c', after: true });
  expect(updated).toContain('# Keep this comment');
  const { sections } = parse(updated);
  expect(sections[0].items.map(row => row.uid)).toEqual(['b', 'c', 'a']);
  expect(sections[0].items[2]).toMatchObject({ custom: 'yes', wait_until: '2027-01-08', skip_after: '2027-01-14' });
  expect(() => editSchedule(yaml, { uid: 'a', target: 'd' })).toThrow(/sections/);
  expect(() => editSchedule(yaml, { volume: 'nt', editions: [] })).toThrow(/at least one/);
});

it('searches collapsed weeks and previews a date without writing', async () => {
  open();
  const search = await screen.findByLabelText('Search readings');
  expect(screen.queryByText('Luke 1')).toBeNull();
  fireEvent.change(search, { target: { value: 'luke 1' } });
  expect(screen.getAllByText('Luke 1').length).toBeGreaterThan(0);
  fireEvent.change(search, { target: { value: '' } });
  fireEvent.change(screen.getByLabelText('Preview date'), { target: { value: '2027-01-05' } });
  expect(await screen.findByLabelText('Actions for Luke 1')).toBeVisible();
  expect(writes()).toHaveLength(0);
});

it('opens the same row actions by keyboard, stages changes and undoes the saved draft', async () => {
  open();
  fireEvent.keyDown(await screen.findByLabelText('Actions for John 1'), { key: 'F10', shiftKey: true });
  await click('Hold');
  await screen.findByText('On hold');
  expect(screen.getByRole('button', { name: 'Edit YAML' })).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Move NRSV up'));
  await screen.findByText(/Translation requirements/);
  expect(writes()).toHaveLength(0);
  await click('Save');
  await screen.findByText('Watchlist saved.');
  expect(writes()[0][1].revision).toBe('one');
  const result = parse(writes()[0][1].yaml);
  expect(result.sections[0].items[1].hold).toBe(true);
  expect(result.metadata.versions.nt).toEqual(['nrsv', 'nirv']);
  await click('Undo save');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
  await click('Save');
  await waitFor(() => expect(writes()[1][1]).toEqual({ yaml, revision: 'two' }));
});

it('blocks invalid YAML locally and preserves a conflicting draft after review', async () => {
  open();
  await click('Edit YAML');
  const input = await screen.findByLabelText('YAML');
  fireEvent.change(input, { target: { value: 'title: [' } });
  await click('Review changes');
  expect(await screen.findByText(/line 1/)).toBeInTheDocument();
  const updated = yaml.replace('Readings', 'January');
  fireEvent.change(input, { target: { value: updated } });
  await click('Review changes');
  expect(await screen.findByText(/− title: Readings/)).toBeVisible();
  expect(screen.getByText(/\+ title: January/)).toBeVisible();
  expect(writes()).toHaveLength(0);
  DaysideAPI.mockRejectedValueOnce({ status: 409 });
  await click('Save YAML');
  expect(await screen.findByText(/newer version/)).toBeVisible();
  await click('Back to editing');
  expect(screen.getByLabelText('YAML')).toHaveValue(updated);
});
