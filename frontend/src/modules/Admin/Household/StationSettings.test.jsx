import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { UnsavedGuardProvider } from '../shared/UnsavedGuardContext.jsx';
import { DaysideAPI } from '../../../lib/api.mjs';
import DeviceEditor from './DeviceEditor.jsx';

vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('./DeviceMixSection.jsx', () => ({ default: () => null }));
vi.mock('../shared/feedback.js', () => ({ notifySuccess: vi.fn(), notifyFailure: vi.fn() }));

afterEach(() => {
  cleanup();
  DaysideAPI.mockReset();
});

const path = '/api/v1/admin/household/devices/test-device';
function editor(station) {
  DaysideAPI.mockImplementation(async url => url === path
    ? { device: { id: 'test-device', type: 'tablet', grants: ['existing'], station } }
    : {
      stationDefaults: { audio: { ceiling: 0.5 }, controls: { mute: false } },
      stationTypes: { piano: { diagnostics: true } },
    });
  render(<MantineProvider>
    <MemoryRouter initialEntries={['/test-device']}>
      <UnsavedGuardProvider>
        <Routes><Route path="/:deviceId" element={<DeviceEditor />} /></Routes>
      </UnsavedGuardProvider>
    </MemoryRouter>
  </MantineProvider>);
}

const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const button = name => screen.getByRole('button', { name });

it('previews policy by catalog type without changing the draft, then reverts and saves only device overrides', async () => {
  editor({ audio: { ceiling: 0.9 }, controls: { mute: true } });
  await screen.findByText('0.5 · Fleet');
  expect(screen.getByText('Off · Fleet')).toBeTruthy();
  change('Preview station type', 'piano');
  expect(screen.getByText('On · Piano')).toBeTruthy();
  expect(button('Save').disabled).toBe(true);
  change('Diagnostics', 'false');
  expect(screen.getByText('Off · Device')).toBeTruthy();
  fireEvent.click(button('Revert'));
  expect(screen.getByText('On · Piano')).toBeTruthy();
  change('Audio ceiling', '');
  change('Mute control', '');
  change('Audio level', '0');
  change('Width (px)', '1280');
  change('Diagnostics', 'false');
  fireEvent.click(screen.getByLabelText('Mouse'));
  fireEvent.click(screen.getByLabelText('Touch'));
  fireEvent.click(button('Save'));
  await waitFor(() => expect(DaysideAPI).toHaveBeenCalledWith(path, {
    station: { diagnostics: false, audio: { level: 0 }, resolution: { width: 1280 }, input: { types: ['mouse', 'touch'] } },
  }, 'PUT'));
});

it('clears the last override explicitly so the service replaces the stored station block', async () => {
  editor({ input: { type: 'remote' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Inherit inputs' }));
  fireEvent.click(button('Save'));
  await waitFor(() => expect(DaysideAPI).toHaveBeenCalledWith(path, { station: {} }, 'PUT'));
});

it('keeps an explicit empty input list and prevents invalid numbers from being saved', async () => {
  editor();
  await screen.findByText('0.5 · Fleet');
  change('Audio level', '1.1');
  expect(button('Save').disabled).toBe(true);
  change('Audio level', '');
  expect(screen.queryByText('Unsaved')).toBeNull();
  change('Height (px)', '0');
  expect(button('Save').disabled).toBe(true);
  fireEvent.click(button('Revert'));
  fireEvent.click(button('Disable all inputs'));
  expect(screen.getByText('None · Device')).toBeTruthy();
  fireEvent.click(button('Save'));
  await waitFor(() => expect(DaysideAPI).toHaveBeenCalledWith(path, { station: { input: { types: [] } } }, 'PUT'));
});
