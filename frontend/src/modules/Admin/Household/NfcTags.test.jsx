// @vitest-environment happy-dom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import NfcTags from './NfcTags.jsx';
const api = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: api }));
afterEach(() => {
  cleanup();
  api.mockReset();
});
function open() {
  render(
    <MemoryRouter>
      <MantineProvider>
        <NfcTags />
      </MantineProvider>
    </MemoryRouter>,
  );
}
it('householdNavigationOpensMedia', async () => {
  api.mockResolvedValue({ tags: [] });
  open();
  expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Media', 'Person', 'Triggers']);
  expect(screen.getByRole('tab', { name: 'Media' }).getAttribute('aria-selected')).toBe('true');
  expect(await screen.findByText('No matching tags')).toBeTruthy();
});
it('inspectionOnlyUsesSessionApi', async () => {
  const row = { uid: '04aabbccddeeff', title: 'Film', kind: 'content', subtitle: 'Artist · plex:1' };
  api.mockImplementation(async (_, body) => (body.uid ? { admin: { ...row, history: [] } } : { tags: [row] }));
  open();
  fireEvent.click(await screen.findByText('Film'));
  await screen.findByText('History');
  expect(screen.getAllByText(/Artist · plex:1/)).toHaveLength(2);
  expect(screen.getAllByText(/eeff/)).toHaveLength(2);
  expect(document.body.textContent).not.toContain(row.uid);
  const requests = api.mock.calls.map(([path, body]) => ({ path, body }));
  expect(requests.every((r) => r.path === '/api/v1/admin/household/nfc' && r.body.op === 'read')).toBe(true);
  expect(screen.queryByText('Run action')).toBeNull();
});

it('keeps server order for ties and ignores a superseded list after a home scan', async () => {
  const first = { uid: '0011', title: 'First', kind: 'content' };
  const second = { uid: '0022', title: 'Second', kind: 'content' };
  let finishOld;
  api
    .mockResolvedValueOnce({ tags: [first, second] })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve;
        }),
    )
    .mockResolvedValue({ tags: [{ ...second, lastReader: 'home', lastUsedAtMs: 10 }, first] });
  open();
  await screen.findByText('First');
  expect(
    screen.getByText('First').compareDocumentPosition(screen.getByText('Second')) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  fireEvent(document, new Event('visibilitychange'));
  fireEvent(document, new Event('visibilitychange'));
  await screen.findByText(/home ·/);
  expect(api.mock.calls[1][3].signal.aborted).toBe(true);
  await act(async () => finishOld({ tags: [] }));
  expect(
    screen.getByText('Second').compareDocumentPosition(screen.getByText('First')) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

it('looks up an unknown UID only on explicit submit and reports failure', async () => {
  api.mockResolvedValueOnce({ tags: [] }).mockRejectedValue(Error());
  open();
  fireEvent.click(screen.getByText('Unassigned'));
  fireEvent.change(await screen.findByLabelText(/Full tag UID/), { target: { value: '04:AA:BB:CC' } });
  expect(api).toHaveBeenCalledTimes(1);
  fireEvent.submit(screen.getByText('Look up tag').closest('form'));
  expect((await screen.findAllByText('Unable to inspect this tag.')).length).toBeGreaterThan(0);
});

it('rejects partial unknown IDs but accepts known legacy IDs', async () => {
  const row = { uid: '04aa', title: 'Film', kind: 'content' };
  api.mockImplementation(async (_, body) => (body.uid ? { admin: row } : { tags: [row] }));
  open();
  fireEvent.click(await screen.findByText('Unassigned'));
  const input = await screen.findByLabelText(/Full tag UID/);
  fireEvent.change(input, { target: { value: '04ab' } });
  const form = screen.getByText('Look up tag').closest('form');
  fireEvent.submit(form);
  expect(api).toHaveBeenCalledTimes(1);
  fireEvent.change(input, { target: { value: '04:aa' } });
  fireEvent.submit(form);
  await screen.findByText('History');
  expect(screen.queryByText('Change assignment')).toBeNull();
});

it.each([403, 409])('pins revision across refresh and never retries a %i write', async (status) => {
  let row = {
    uid: '04aa',
    title: 'Film',
    kind: 'content',
    revision: 'a'.repeat(32),
    editable: true,
    canRemove: true,
    mapping: { contentId: 'plex:1' },
  };
  api.mockImplementation(async (_, body) => {
    if (body.op === 'remove') throw Object.assign(Error(), { status });
    return body.uid ? { admin: row } : { tags: [row] };
  });
  open();
  fireEvent.click(await screen.findByText('Film'));
  fireEvent.click(await screen.findByText('Remove assignment'));
  row = { ...row, title: 'Replacement', revision: 'b'.repeat(32) };
  fireEvent.click(screen.getByText('Refresh'));
  await screen.findAllByText('Replacement');
  fireEvent.click(screen.getByText('Confirm removal'));
  await screen.findAllByText(status === 403 ? /Permission denied/ : /changed elsewhere/);
  expect(api.mock.calls.map((c) => c[1]).filter((c) => c.op === 'remove')).toEqual([
    { op: 'remove', uid: '04aa', revision: 'a'.repeat(32) },
  ]);
  expect(screen.queryByText('Confirm removal')).toBeNull();
});

vi.mock('../../../../../__capabilities/content-catalog/browser/picker.mjs', () => ({
  ContentCombobox: () => null,
}));

it('refreshes the list, selects the destination and ends editing after a save', async () => {
  let row = {
    uid: '04aa',
    title: 'Film',
    kind: 'content',
    mapping: { contentId: 'plex:1' },
    revision: 'a'.repeat(32),
    people: [{ id: 'a', name: 'Ana' }],
    editable: true,
    canMap: true,
  };
  let finish;
  api.mockImplementation(async (_, body) => {
    if (body.op === 'map') {
      expect(body).toEqual({ op: 'map', uid: '04aa', revision: 'a'.repeat(32), personId: 'a' });
      row = { ...row, kind: 'person', mapping: { personId: 'a' }, title: 'Ana', revision: 'b'.repeat(32) };
      return new Promise((resolve) => {
        finish = () => resolve({ admin: row });
      });
    }
    return body.uid ? { admin: row } : { tags: [row] };
  });
  open();
  fireEvent.click(await screen.findByText('Film'));
  fireEvent.click(await screen.findByText('Change assignment'));
  fireEvent.change(screen.getByLabelText('Assignment type'), { target: { value: 'person' } });
  fireEvent.change(screen.getByLabelText('Household member'), { target: { value: 'a' } });
  fireEvent.click(screen.getByText('Save'));
  fireEvent.click(screen.getByText('Confirm change'));
  expect(screen.getByText('Confirm change').closest('button').disabled).toBe(true);
  await act(async () => finish());
  expect(screen.getByRole('tab', { name: 'Person', hidden: true }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getAllByText('Ana')).toHaveLength(2);
  expect(screen.queryByText('Confirm change')).toBeNull();
});

it('returns to Unassigned after removal even when the write resolves immediately', async () => {
  let row = {
    uid: '04aa',
    title: 'Film',
    kind: 'content',
    revision: 'a'.repeat(32),
    editable: true,
    canRemove: true,
  };
  api.mockImplementation(async (_, body) => {
    if (body.op === 'remove')
      row = { ...row, title: 'Blank', kind: 'unmapped', revision: 'b'.repeat(32), canRemove: false };
    return body.uid ? { admin: row } : { tags: [row] };
  });
  open();
  fireEvent.click(await screen.findByText('Film'));
  fireEvent.click(await screen.findByText('Remove assignment'));
  fireEvent.click(screen.getByText('Cancel'));
  expect(api.mock.calls.every(([, body]) => body.op === 'read')).toBe(true);
  fireEvent.click(screen.getByText('Remove assignment'));
  fireEvent.click(screen.getByText('Confirm removal'));
  await screen.findByText('Blank');
  expect(screen.getByText('Unassigned tags')).toBeTruthy();
});

it('explains a refused read once, without a loading list', async () => {
  api.mockRejectedValue(Object.assign(new Error('HTTP 403: Forbidden'), { status: 403 }));
  open();
  expect(await screen.findByText(/only for accounts with the owner or admin role/)).toBeTruthy();
  expect(screen.queryByText('Loading tags…')).toBeNull();
  expect(screen.queryByRole('tab')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Unassigned' })).toBeNull();
});

it('does not claim to be loading after a failed read', async () => {
  api.mockRejectedValue(new Error('offline'));
  open();
  expect(await screen.findByText('Unable to load NFC tags.')).toBeTruthy();
  expect(screen.queryByText('Loading tags…')).toBeNull();
});
