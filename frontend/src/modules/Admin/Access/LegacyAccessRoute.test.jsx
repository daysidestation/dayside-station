import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';
import LegacyAccessRoute from './LegacyAccessRoute.jsx';

afterEach(cleanup);
const open = (at, sessionMode) => render(<MemoryRouter initialEntries={[at]}>
  <PublicAuthContext.Provider value={{ data: { householdId: 'home', sessionMode } }}><Routes>
    <Route path="/admin/access" element={<p>the Access view</p>} />
    <Route path="/admin/household/access" element={<LegacyAccessRoute><p>the role editors</p></LegacyAccessRoute>} />
    <Route path="/admin/household/access/:section" element={<LegacyAccessRoute><p>the role editors</p></LegacyAccessRoute>} />
    <Route path="/admin/developer/api-explorer" element={<LegacyAccessRoute><p>the explorer</p></LegacyAccessRoute>} />
  </Routes></PublicAuthContext.Provider>
</MemoryRouter>);

it.each(['/admin/household/access', '/admin/household/access/roles', '/admin/developer/api-explorer'])(
  'sends %s into the Access view on a station without scoped sign-in', at => {
    open(at, 'legacy');
    expect(screen.getByText('the Access view')).toBeTruthy();
  });

it('keeps the editors and the explorer where they work', () => {
  open('/admin/household/access/roles', 'scoped');
  expect(screen.getByText('the role editors')).toBeTruthy();
  cleanup();
  open('/admin/developer/api-explorer', 'scoped');
  expect(screen.getByText('the explorer')).toBeTruthy();
});
