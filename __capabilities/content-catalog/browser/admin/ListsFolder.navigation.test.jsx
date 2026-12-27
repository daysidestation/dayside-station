import React from 'react';
import { MantineProvider } from '@mantine/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { agendaEditorUrl, agendaPages } from '../../../../__app_modules/household/agenda/portable/agendaRoutes.mjs';
import ListsIndex from './ListsIndex.jsx';
import ListsFolder from './ListsFolder.jsx';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';

vi.mock('../../../../frontend/src/lib/api.mjs', async original => ({ ...await original(), DaysideAPI: vi.fn() }));

const menus = '/admin/content/lists/menus';
const api = '/api/v1' + menus;
beforeEach(() => { DaysideAPI.mockReset(); });

it('warms the filtered row and its neighbors in the original list order', async () => {
  const makeItem = index => ({ label: `Folder item ${index}`, input: `plex:folder-${index}` });
  const sections = [
    { title: 'First section', items: [0, 1, 2, 3, 4].map(makeItem) },
    { title: 'Second section', items: [5, 6, 7, 8].map(makeItem) },
  ];
  DaysideAPI.mockImplementation(async path => {
    if (path === api + '/first') return { title: 'Folder', sections };
    if (path.startsWith('/api/v1/info/plex/')) return { title: path.split('/').at(-1) };
    return { items: [] };
  });

  await act(async () => openFolder());
  fireEvent.change(screen.getByPlaceholderText('Search items...'), { target: { value: 'Folder item 5' } });
  fireEvent.mouseEnter(await screen.findByTestId('item-row-1-0'));

  const siblingReads = DaysideAPI.mock.calls.map(([path]) => path).filter(path => path.startsWith('/api/v1/siblings/'));
  expect(siblingReads).toEqual([3, 4, 5, 6, 7].map(index => `/api/v1/siblings/plex/folder-${index}`));
});

function openFolder({ showIndex = false, pageForMissingMenu } = {}) {
  render(<MantineProvider env="test"><MemoryRouter initialEntries={[menus + '/first']}>
    <Link to={menus + '/second'}>Open another folder</Link>
    <Link to={menus}>Browse menus</Link>
    <Link to="/admin/content/lists/watchlists">Browse watchlists</Link>
    <Routes>
      <Route path="/admin/content/lists/:type" element={showIndex ? <ListsIndex /> : <span>Collection</span>} />
      <Route path="/admin/content/lists/:type/:name" element={<ListsFolder resolveListEditor={agendaEditorUrl} agendasIndexUrl={agendaPages.index()} pageForMissingMenu={pageForMissingMenu} />} />
      <Route path="/admin/content/agendas/meeting" element={<span>Agenda</span>} />
    </Routes>
  </MemoryRouter></MantineProvider>);
}

async function confirmDelete() {
  await screen.findByText('First');
  fireEvent.click(screen.getByTestId('list-menu-button'));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete Menu' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete Menu' }));
  await waitFor(() => expect(DaysideAPI).toHaveBeenCalledWith(api + '/first', {}, 'DELETE'));
}

it.each([false, true])('only navigates for a confirmed delete in the current folder (departed=%s)', async departed => {
  const deletion = Promise.withResolvers();
  DaysideAPI.mockImplementation((path, body, method) => method === 'DELETE'
    ? deletion.promise : Promise.resolve({ title: path.split('/').pop(), sections: [] }));
  openFolder();
  await confirmDelete();
  if (departed) {
    fireEvent.click(screen.getByText('Open another folder'));
    await screen.findByText('Second');
  }
  await act(async () => deletion.resolve({}));
  expect(screen.getByText(departed ? 'Second' : 'Collection')).toBeInTheDocument();
  expect(DaysideAPI.mock.calls.filter(([path]) => path === api)).toEqual([]);
});

it.each(['menus', 'watchlists'])('refreshes only the deleted collection when %s is open at commit', async type => {
  const deletion = Promise.withResolvers();
  const collection = '/api/v1/admin/content/lists/' + type;
  let committed = false;
  DaysideAPI.mockImplementation((path, body, method) => {
    if (method === 'DELETE') return deletion.promise;
    if (path === collection) return Promise.resolve({ lists: [{ name: committed ? 'updated' : 'original' }] });
    return Promise.resolve({ title: 'first', sections: [] });
  });
  openFolder({ showIndex: true });
  await confirmDelete();
  fireEvent.click(screen.getByText('Browse ' + type));
  await screen.findByTestId('list-card-original');
  committed = true;
  await act(async () => deletion.resolve({}));
  expect(screen.getByTestId(type === 'menus' ? 'list-card-updated' : 'list-card-original')).toBeInTheDocument();
  expect(DaysideAPI.mock.calls.filter(([path]) => path === collection)).toHaveLength(type === 'menus' ? 2 : 1);
});

it('keeps the committed section and retries only its list read', async () => {
  const sections = [{ title: 'Existing', items: [] }];
  let reads = 0;
  const followup = Promise.withResolvers();
  const retry = Promise.withResolvers();
  const writes = [];
  DaysideAPI.mockImplementation(async (path, body, method) => {
    if (method === 'POST' && path === api + '/first/sections') {
      writes.push(body);
      sections.push({ ...body, items: [] });
      return { ok: true, sectionIndex: 1 };
    }
    if (path === api + '/first') {
      reads++;
      if (reads === 2) await followup.promise;
      if (reads === 3) await retry.promise;
      return { sections: [...sections] };
    }
    return {};
  });
  openFolder();
  await screen.findByText('Existing');
  const add = screen.getByRole('button', { name: 'Add Section' });
  fireEvent.click(add);
  await waitFor(() => expect(reads).toBe(2));
  expect(add).toBeDisabled();
  fireEvent.click(add);
  expect(writes).toHaveLength(1);
  await act(async () => followup.reject(new Error('List read failed')));
  const region = await screen.findByRole('region', { name: 'List contents' });
  await within(region).findByText('Change saved. Could not refresh the list.');
  fireEvent.click(within(region).getByRole('button', { name: 'Retry' }));
  expect(region).toHaveFocus();
  expect(region).toHaveAttribute('aria-busy', 'true');
  await act(async () => retry.resolve());
  expect(region).toHaveFocus();
  expect(within(region).getByText('Section 2')).toBeInTheDocument();
  expect(within(region).queryByRole('alert')).toBeNull();
  expect(writes).toEqual([{ title: 'Section 2' }]);
  expect(reads).toBe(3);
});

it('leaves a refused section add available for correction without refreshing the list', async () => {
  DaysideAPI.mockImplementation(async (path, body, method) => {
    if (method === 'POST') throw new Error('Section title rejected');
    return { sections: [{ title: 'Existing', items: [] }] };
  });
  openFolder();
  await screen.findByText('Existing');
  const add = screen.getByRole('button', { name: 'Add Section' });
  fireEvent.click(add);
  await screen.findByText('Section title rejected');
  expect(add).toBeEnabled();
  expect(screen.queryByText(/Change saved/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  expect(DaysideAPI.mock.calls.map(([, , method]) => method)).toEqual(['GET', 'POST']);
});

it('moves to the newly created section index before refreshing the compound change', async () => {
  const summary = [];
  DaysideAPI.mockImplementation(async (path, body, method) => {
    if (path === api + '/first') {
      summary.push(method);
      return { sections: [{ title: 'Existing', items: [{ uid: 'a', label: 'First item' }] }] };
    }
    if (path.endsWith('/sections')) {
      summary.push([method, body]);
      return { ok: true, sectionIndex: 3 };
    }
    if (path.endsWith('/items/move')) summary.push([method, body]);
    return {};
  });
  openFolder();
  const row = await screen.findByTestId('item-row-0-0');
  fireEvent.contextMenu(row.querySelector('.drag-handle'));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'New Section' }));
  await waitFor(() => expect(summary).toEqual([
    'GET',
    ['POST', { title: 'Section 2' }],
    ['PUT', { from: { section: 0, index: 0 }, to: { section: 3, index: 0 } }],
    'GET',
  ]));
});

it('keeps a cross-section edit open without writing when the item has no stable UID', async () => {
  DaysideAPI.mockImplementation(async path => {
    if (path === api + '/first') return { sections: [
      { title: 'Source', items: [{ label: 'Item A', input: 'plex:item-a', action: 'Play', shuffle: true }] },
      { title: 'Destination', items: [] },
    ] };
    return {};
  });
  openFolder();
  const region = await screen.findByRole('region', { name: 'List contents' });
  fireEvent.click(within(region).getByRole('button', { name: 'Edit settings for Item A (Shuffle)' }));
  const dialog = await screen.findByRole('dialog', { name: 'Edit Item' });
  fireEvent.click(within(dialog).getByRole('textbox', { name: 'Section' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Destination' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

  await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Save Changes' })).toBeEnabled());
  expect(DaysideAPI.mock.calls.filter(([, , method]) => method !== 'GET')).toEqual([]);
});

function openListRow(input) {
  const items = [{ label: 'Meeting', action: 'List', input }];
  DaysideAPI.mockImplementation(async path => path === api + '/first'
    ? { title: 'First', sections: [{ items }] } : { title: 'Meeting', sections: [] });
  openFolder();
}

it('opens an agenda without fetching a menu of the same name', async () => {
  openListRow('agenda:meeting');
  fireEvent.click(await screen.findByTitle('Open list: meeting'));
  expect(await screen.findByText('Agenda')).toBeInTheDocument();
  expect(DaysideAPI.mock.calls.map(([path]) => path)).not.toContain(api + '/meeting');
});

it('keeps a regular sublist of the same name in the menu editor', async () => {
  openListRow('menu:meeting');
  fireEvent.click(await screen.findByTitle('Open list: meeting'));
  await waitFor(() => expect(DaysideAPI.mock.calls.map(([path]) => path)).toContain(api + '/meeting'));
});

it('does not offer menu navigation for a malformed agenda ID', async () => {
  openListRow('agenda:meeting/bogus');
  await screen.findByTestId('item-row-0-0');
  expect(screen.queryByTitle('Open list: meeting/bogus')).toBeNull();
});

it('offers recovery after a missing menu and restores an empty result on retry', async () => {
  DaysideAPI.mockRejectedValueOnce(Object.assign(new Error('Missing menu'), { status: 404 }))
    .mockResolvedValue({ title: 'First', sections: [] });
  openFolder();
  await screen.findByText('Could not load the list');
  expect(screen.queryByText('No items yet')).toBeNull();
  expect(screen.getByRole('link', { name: 'Browse agendas' })).toHaveAttribute('href', '/admin/content/agendas');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('No items yet')).toBeInTheDocument();
  expect(screen.queryByText('Could not load the list')).toBeNull();
});

describe('an address of a menu that is gone', () => {
  const refuse = status => DaysideAPI.mockRejectedValue(Object.assign(new Error('HTTP ' + status), { status }));

  it('opens the agenda the menu became', async () => {
    refuse(404);
    const pageForMissingMenu = vi.fn(async () => '/admin/content/agendas/meeting');
    openFolder({ pageForMissingMenu });
    expect(await screen.findByText('Agenda')).toBeInTheDocument();
    expect(pageForMissingMenu).toHaveBeenCalledWith('first', expect.anything());
  });

  it.each([['no agenda has its name', async () => null], ['the agendas cannot be read', async () => { throw new Error('offline'); }]])(
    'says in plain words that it is missing when %s', async (_why, pageForMissingMenu) => {
      refuse(404);
      openFolder({ pageForMissingMenu });
      expect(await screen.findByText(/There is no menu with this name/)).toBeInTheDocument();
      expect(screen.queryByText(/HTTP 404/)).toBeNull();
      expect(screen.getByRole('link', { name: 'Browse agendas' })).toBeInTheDocument();
    });

  it.each([403, 500])('does not look for an agenda after a %s', async status => {
    refuse(status);
    const pageForMissingMenu = vi.fn();
    openFolder({ pageForMissingMenu });
    await screen.findByText('Could not load the list');
    expect(pageForMissingMenu).not.toHaveBeenCalled();
  });
});
