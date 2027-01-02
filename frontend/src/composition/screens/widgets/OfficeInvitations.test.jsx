// @vitest-environment dayside-dom
import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const shown = vi.hoisted(() => []);
vi.mock('../../../../../__app_modules/games/together/browser/together.mjs', () => ({
  TogetherInvites: ({ screenId }) => { shown.push(screenId); return <p data-testid="invites">{screenId}</p>; },
}));
vi.mock('../../../hooks/useWebSocket.js', () => ({ useWebSocketSubscription: () => {} }));
vi.mock('../../../../../__capabilities/screen-host/browser/overlays.mjs', () => ({
  useScreenOverlay: () => ({ showOverlay() {}, dismissOverlay() {}, fullscreenComponent: null }),
}));
vi.mock('../../../../../__capabilities/screen-host/browser/pip.mjs', () => ({ usePip: () => ({}) }));
vi.mock('../../../../../__capabilities/screen-host/browser/piano.mjs', () => ({ usePianoOwnership: () => ({ isCurrent: () => true }) }));
vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: async () => [] }));
vi.mock('../../../../../__app_modules/learning/piano/browser/game-platform/input/useSoloKeyTap.js', () => ({ useSoloKeyTap: () => {} }));
vi.mock('../../../../../__app_modules/learning/piano/browser/PianoKiosk/useSchoolGameAccess.js', () => ({ default: () => ({ status: 'loading', unlocked: false }) }));
vi.mock('./OwnedPiano.jsx', () => ({ default: () => null }));

import OfficeInvitations from './OfficeInvitations.jsx';

afterEach(() => { cleanup(); shown.length = 0; });

/** What `useScreenPair` answers for one page of the office device. */
const tvPage = (lead) => ({ paired: true, tv: true, lead, other: 'office-monitor', ready: true });
const monitorPage = (lead) => ({ paired: true, tv: false, lead, other: 'office-tv', ready: true });

describe('OfficeInvitations on the two screens of the office', () => {
  it('shows on the TV page, for the office device, while the TV is main', () => {
    render(<OfficeInvitations screenId="office-tv" deviceId="office-tv" pair={tvPage(true)} />);
    expect(shown).toEqual(['office-tv']);
  });

  it('shows on the monitor page, for the office device, while the monitor is main', () => {
    render(<OfficeInvitations screenId="office-monitor" deviceId="office-monitor" pair={monitorPage(true)} />);
    expect(shown).toEqual(['office-tv']);
  });

  it('never shows on the screen that is not main, so exactly one of the two shows it', () => {
    const tvMain = [tvPage(true), monitorPage(false)];
    const monitorMain = [tvPage(false), monitorPage(true)];
    for (const [tv, monitor] of [tvMain, monitorMain]) {
      shown.length = 0;
      const a = render(<OfficeInvitations screenId="office-tv" deviceId="office-tv" pair={tv} />);
      const b = render(<OfficeInvitations screenId="office-monitor" deviceId="office-monitor" pair={monitor} />);
      expect(shown).toHaveLength(1);
      expect(shown).toEqual(['office-tv']);
      a.unmount(); b.unmount();
    }
  });

  it('shows on neither screen while the station has not said which is main', () => {
    render(<OfficeInvitations screenId="office-tv" deviceId="office-tv" pair={{ paired: null, tv: false, lead: true, ready: false }} />);
    render(<OfficeInvitations screenId="office-monitor" deviceId="office-monitor" pair={{ paired: true, tv: false, lead: true, other: 'office-tv', ready: false }} />);
    expect(shown).toEqual([]);
  });

  it('keeps showing on an office page with no partner', () => {
    render(<OfficeInvitations screenId="office" deviceId="office-tv" pair={{ paired: false, tv: false, lead: true, other: null }} />);
    expect(shown).toEqual(['office-tv']);
  });

  it('shows on no other screen', () => {
    render(<OfficeInvitations screenId="living-room" deviceId="living-room-tv" pair={{ paired: false, tv: false, lead: true }} />);
    expect(shown).toEqual([]);
  });
});
