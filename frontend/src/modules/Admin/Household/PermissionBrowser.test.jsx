import React, { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import PermissionBrowser from './PermissionBrowser.jsx';
import AccessSettings from './AccessSettings.jsx';

const { resource, explorerCatalog } = vi.hoisted(() => ({ resource: vi.fn(), explorerCatalog: vi.fn(() => ({})) }));
vi.mock('../Explorer/useExplorerCatalog.js', () => ({ useExplorerCatalog: explorerCatalog }));
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
const permissions = ['map', 'read'].map((action) => ({
  id: `nfc.tags.${action}`, serviceId: 'nfc', resourceType: 'device', scope: 'household', sensitive: false,
  effects: [action === 'read' ? 'read' : 'write'], operations: [{ operation: `POST /tags/${action}`, operationId: `tags.${action}` }],
}));
function renderView(view) {
  return render(<MantineProvider><MemoryRouter>{view}</MemoryRouter></MantineProvider>);
}
afterEach(() => { cleanup(); resource.mockReset(); explorerCatalog.mockReset(); explorerCatalog.mockReturnValue({}); });
it('keyboard selects partial branch', () => {
  function Selection() {
    const [selected, setSelected] = useState(['nfc.tags.map']);
    return <PermissionBrowser permissions={permissions} roles={[]} selected={selected} onChange={setSelected} />;
  }
  renderView(<Selection />);
  fireEvent.keyDown(screen.getByRole('button', { name: 'Expand nfc' }), { key: 'Enter' });
  expect(screen.getByRole('checkbox',{name:'device'}).indeterminate).toBe(true);
  fireEvent.keyDown(screen.getByRole('button', { name: 'Expand device' }), { key: 'Enter' });
  expect(screen.queryByRole('link',{name:/Explorer/})).toBeNull();
  expect(screen.getByText('nfc.tags.map')).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('checkbox', { name: 'device' }), { key: ' ' });
  expect(screen.getByRole('checkbox', { name: 'device' }).checked).toBe(true);
});
it('searches operations, shows no matches and gates Explorer separately', () => {
  renderView(<PermissionBrowser permissions={permissions} roles={[]} selected={[]} canExplore />);
  fireEvent.change(screen.getByRole('textbox', { name: 'Search permissions' }), { target: { value: 'POST /tags/map' } });
  expect(screen.getByText('nfc.tags.map')).toBeTruthy();
  expect(screen.queryByText('nfc.tags.read')).toBeNull();
  expect(screen.getByRole('link', { name: /Explorer/ }).getAttribute('href')).toBe('/admin/developer/api-explorer');
  fireEvent.change(screen.getByRole('textbox', { name: 'Search permissions' }), { target: { value: 'unknown' } });
  expect(screen.getByText('No matching permissions.')).toBeTruthy();
});
it('denied inspect does not load the catalog', () => {
  resource.mockReturnValue({ error: { status: 403 } });
  renderView(<AccessSettings />);
  expect(screen.getByRole('alert').textContent).toMatch(/access settings unavailable/i);
  expect(resource).toHaveBeenCalledTimes(1);
});
it('catalog failure is shown only after authorized inspect', () => {
  resource.mockImplementation(path => path.endsWith('/catalog') ? { error: { status: 503 } } : {
    data: { householdId: 'home', revision: 1, catalogAvailable: true, roles: [], permissions: [], services: [], history: [] },
  });
  renderView(<AccessSettings />);
  expect(screen.getByRole('alert').textContent).toMatch(/permission catalog unavailable/i);
});

it.each([false, true])('separately checks Explorer access (%s)', canExplore => {
  explorerCatalog.mockReturnValue(canExplore ? { catalog: { openApi: { paths: {} }, permissions: [] } } : { status: 403 });
  resource.mockImplementation(path => {
    if (path.endsWith('/catalog')) return { data: { permissions } };
    return { data: { householdId: 'home', revision: 1, catalogAvailable: true, roles: [], permissions: [], services: [], history: [], canChange: false } };
  });
  renderView(<AccessSettings />);
  expect(Boolean(screen.queryByRole('link', { name: /Explorer/ }))).toBe(canExplore);
  expect(screen.getByText(/Read-only access/)).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: 'nfc' }).disabled).toBe(true);
});

it('keeps the review and history visible with catalog contracts off', () => {
  resource.mockReturnValue({ data: { householdId: 'home', revision: 1, catalogAvailable: false, permissions: [], services: [], history: [] } });
  renderView(<AccessSettings />);
  expect(screen.getByText('Household permission review · home')).toBeTruthy();
  expect(screen.getByText('Audit history')).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: 'Search permissions' })).toBeNull();
  expect(resource).toHaveBeenCalledTimes(1);
});

it('uses projected future actions for fixed selections and inherited built-ins', () => {
  const fixed = { ...permissions[1], id: 'nfc.fixed', defaultRoles: [] };
  const ownerOnly = { ...permissions[1], id: 'nfc.owner-default', defaultRoles: ['owner'] };
  const roles = [
    { id: 'selector', name: 'Selector', direct: [fixed.id], inherited: [], futureActions: [],
      future: [{ path: ['selector'], serviceId: 'nfc', effects: ['read'], includeFuture: true }] },
    { id: 'ancestor', name: 'Ancestor', direct: [ownerOnly.id], inherited: [], futureActions: [],
      future: [{ path: ['ancestor', 'owner'], defaultRole: 'owner' }] },
    { id: 'owner', name: 'Owner', direct: [ownerOnly.id], inherited: [], futureActions: [ownerOnly.id], future: [] },
  ];
  renderView(<PermissionBrowser permissions={[fixed, ownerOnly]} roles={roles} />);
  fireEvent.change(screen.getByRole('textbox', { name: 'Search permissions' }), { target: { value: fixed.id } });
  expect(screen.getByText('Reviewed future defaults: None')).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox', { name: 'Search permissions' }), { target: { value: ownerOnly.id } });
  expect(screen.getByText('Reviewed future defaults: Owner')).toBeTruthy();
});
