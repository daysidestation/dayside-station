// @vitest-environment happy-dom
import React from 'react';
import { expect, it, vi, afterEach } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import AdminApp from './AdminApp.jsx';

vi.mock('../modules/Admin/shared/AdminSessionBoundary.jsx', () => ({ default: ({children}) => children }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function Back() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>Browser back</button>;
}
it('opens the registered NFC route directly and returns to Devices through history', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ tags: [], devices: [] }), {status:200})));
  render(<MemoryRouter initialEntries={['/admin/household/devices','/admin/household/nfc']}>
    <Back/><Routes><Route path="/admin/*" element={<AdminApp/>}/></Routes>
  </MemoryRouter>);
  expect(await screen.findByRole('tab', {name:'Media'})).toBeTruthy();
  fireEvent.click(screen.getByText('Browser back'));
  expect(await screen.findByRole('button',{name:'Add a device'})).toBeTruthy();
  fireEvent.click(screen.getAllByRole('link',{name:'NFC tags'}).at(-1));
  expect(await screen.findByRole('tab', {name:'Media'})).toBeTruthy();
});
