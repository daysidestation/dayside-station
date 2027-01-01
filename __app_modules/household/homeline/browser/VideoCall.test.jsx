import React from 'react';
import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const api = vi.hoisted(() => vi.fn(() => new Promise(() => {})));
vi.mock('../../../../frontend/src/lib/api.mjs', async (original) => ({ ...(await original()), DaysideAPI: api }));
import VideoCall from './VideoCall.jsx';

it('says calls open on a household screen, and asks for no call, in a browser that is not one', () => {
  render(<VideoCall />);
  expect(screen.getByText(/Video calls open on a household screen/)).toBeTruthy();
  expect(api).not.toHaveBeenCalled();
});

vi.mock('../../../../__capabilities/calling/browser/screen-media.mjs', () => ({
  useEchoReference() {}, useScreenMedia: () => ({ bridge: {}, videoRef: { current: null } }),
}));
vi.mock('../../../../__capabilities/calling/browser/public.mjs', () => ({
  useCallSignaling: () => ({}), useMediaHealth: () => ({}), useWebRTCPeer: () => ({}),
  useShareIn: () => ({ hangUp() {} }), SharedPicture: () => null,
}));
vi.mock('../../../../__capabilities/screen-host/browser/companion.mjs', () => ({ useScreenPair: () => ({ lead: true }) }));
vi.mock('../../../../frontend/src/lib/hooks/useDeviceConfig.js', () => ({ useDeviceConfig: () => ({ devices: {} }) }));
import ScreenView from './screen/ScreenView.jsx';

it.each([VideoCall, ScreenView])('reserves the picture while $name joins', Component => {
  api.mockClear();
  const { container } = render(<Component device="test" deviceId="test" />);
  expect(api.mock.calls[0][0]).toMatch(/join-active/);
  expect(container.querySelector('[aria-hidden="true"] .ds-skeleton')).toBeTruthy();
});
