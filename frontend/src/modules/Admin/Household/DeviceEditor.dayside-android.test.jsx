import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { UnsavedGuardProvider } from '../shared/UnsavedGuardContext.jsx';

const daysideApi = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: daysideApi }));

import DeviceEditor from './DeviceEditor.jsx';

function renderEditor(device) {
  daysideApi.mockResolvedValueOnce({ device });
  return render(
    <MantineProvider>
      <MemoryRouter initialEntries={['/admin/household/devices/tablet']}>
        <UnsavedGuardProvider>
          <Routes>
            <Route path="/admin/household/devices/:deviceId" element={<DeviceEditor />} />
          </Routes>
        </UnsavedGuardProvider>
      </MemoryRouter>
    </MantineProvider>,
  );
}

afterEach(() => {
  cleanup();
  daysideApi.mockReset();
});

describe('DeviceEditor Android kiosk app entry point', () => {
  it('shows a console link for a device on the Android kiosk app', async () => {
    renderEditor({
      id: 'tablet',
      type: 'tablet',
      content_control: { provider: 'dayside-android', host: 'kiosk.test' },
    });
    expect(await screen.findByRole('button', { name: 'Kiosk Console' })).toBeTruthy();
  });

  it('does not show the console link for other content providers', async () => {
    renderEditor({ id: 'tablet', type: 'linux-pc', content_control: { provider: 'websocket' } });
    await screen.findByText('tablet');
    expect(screen.queryByRole('button', { name: 'Kiosk Console' })).toBeNull();
  });

  it('names a type that Add a device does not offer', async () => {
    renderEditor({ id: 'tablet', type: 'android-tablet' });
    expect((await screen.findByLabelText('Type')).value).toBe('Android tablet');
  });
});
