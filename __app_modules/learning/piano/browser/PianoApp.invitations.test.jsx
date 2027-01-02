/**
 * The piano kiosk's invitation layer follows the office's rule: Play is offered only once the school check has answered
 * yes. `blocked` is the reason when it answered no; `checking` is true while it has not answered.
 */
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ school: { status: 'loading', unlocked: false }, user: 'kid-a', testing: false, props: null, config: {} }));
vi.mock('../../../games/together/browser/together.mjs', () => ({ TogetherInvites: (props) => { h.props = props; return null; } }));
vi.mock('./PianoKiosk/PianoConfig.jsx', async (original) => ({ ...(await original()), usePianoKioskConfig: () => ({ basePath: '/piano', config: h.config }) }));
vi.mock('./PianoKiosk/PianoMidiContext.jsx', async (original) => ({ ...(await original()), usePianoAnswerKeys: () => new Map() }));
vi.mock('./PianoKiosk/PianoUserContext.jsx', async (original) => ({
  ...(await original()),
  usePianoUser: () => ({ users: [{ id: 'kid-a', name: 'Kid A', schoolLearner: true }], currentUser: h.user }),
}));
vi.mock('./PianoKiosk/useSchoolGameAccess.js', () => ({ default: () => h.school }));
vi.mock('./PianoKiosk/kioskDeviceIdentity.js', async (original) => ({ ...(await original()), readKioskDeviceId: () => 'piano' }));
vi.mock('../../../../frontend/src/lib/testMode.js', async (original) => ({ ...(await original()), useTestMode: () => h.testing }));
vi.mock('react-router-dom', async (original) => ({ ...(await original()), useNavigate: () => () => {} }));

import { PianoInvitations } from './PianoApp.jsx';

beforeEach(() => { h.school = { status: 'loading', unlocked: false }; h.user = 'kid-a'; h.testing = false; h.props = null; h.config = {}; });

describe('PianoInvitations and the school check', () => {
  it('still checking: no Play yet, and no reason', () => {
    render(<PianoInvitations />);
    expect(h.props).toMatchObject({ checking: true, blocked: null });
  });
  it('locked: the reason, no checking', () => {
    h.school = { status: 'ready', unlocked: false };
    render(<PianoInvitations />);
    expect(h.props).toMatchObject({ checking: false, blocked: 'Finish school first' });
  });
  it('unlocked: Play as before', () => {
    h.school = { status: 'ready', unlocked: true };
    render(<PianoInvitations />);
    expect(h.props).toMatchObject({ checking: false, blocked: null });
  });
  it('games off by an admin: the reason, no Play', () => {
    h.school = { status: 'ready', unlocked: true };
    h.config = { gameAccess: { disabledFor: ['kid-a'] } };
    render(<PianoInvitations />);
    expect(h.props).toMatchObject({ checking: false, blocked: 'Games are off for this player' });
  });
  it('nobody signed in, or the guest: a game needs a player first', () => {
    for (const user of [null, 'guest']) {
      h.user = user;
      render(<PianoInvitations />);
      expect(h.props).toMatchObject({ checking: false, blocked: 'Pick who is playing first' });
    }
  });
});
