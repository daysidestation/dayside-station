import React from 'react';
import { render } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../../../frontend/src/lib/logging/Logger.js', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { default: () => ({ child: () => log }) };
});
vi.mock('../../../../../../__capabilities/screen-host/browser/publishers/DeviceStatePublisher.jsx', () => ({
  DeviceStatePublisher: ({ deviceId, appId, label }) => <i data-testid="state-publisher" data-device={deviceId} data-app={appId} data-label={label} />,
}));

import { wsService } from '../../../../../../frontend/src/services/WebSocketService.js';
import { FitnessCastReceiver } from './FitnessCastReceiver.jsx';

describe('FitnessCastReceiver: one mount for the kiosk', () => {
  let send;
  beforeEach(() => {
    vi.spyOn(wsService, 'connect').mockImplementation(() => {});
    send = vi.spyOn(wsService, 'send').mockImplementation(() => true);
  });
  afterEach(() => vi.restoreAllMocks());

  it('mounts the command receiver and the state publisher together for the same device', () => {
    const { getByTestId, unmount } = render(<FitnessCastReceiver deviceId="kiosk-1" onPlay={vi.fn()} />);
    expect(getByTestId('state-publisher').dataset.device).toBe('kiosk-1');
    expect(getByTestId('state-publisher').dataset.app).toBe('fitness');
    expect(getByTestId('state-publisher').dataset.label).toBe('Fitness'); // what a remote shows a person
    expect(send.mock.calls.map(([f]) => f).filter((f) => f?.topic === 'command-handler-presence:kiosk-1')[0]).toMatchObject({ online: true });
    unmount();
  });

  it('with no device identity it mounts neither', () => {
    const { queryByTestId, unmount } = render(<FitnessCastReceiver deviceId={null} onPlay={vi.fn()} />);
    expect(queryByTestId('state-publisher')).toBeNull();
    expect(send).not.toHaveBeenCalled();
    unmount();
  });
});
