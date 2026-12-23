import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const repairConnection = vi.hoisted(() => vi.fn());
const connection = vi.hoisted(() => ({
  health: { state: 'ready', everReady: true },
  repair: { state: 'idle', message: null },
  repairConnection,
  doctor: null,
}));
vi.mock('./usePianoConnection.js', () => ({ usePianoConnection: () => connection }));
const speaker = vi.hoisted(() => ({ needsHelp: false, told: false }));
vi.mock('./usePianoSpeakerHelp.js', () => ({ usePianoSpeakerHelp: () => ({ needsHelp: speaker.needsHelp, told: speaker.told }) }));

import PianoLinkBanner from './PianoLinkBanner.jsx';

describe('PianoLinkBanner', () => {
  beforeEach(() => {
    repairConnection.mockClear();
    Object.assign(connection.health, { state: 'ready', everReady: true });
    Object.assign(connection.repair, { state: 'idle', message: null });
    connection.repair = { state: 'idle', message: null };
    speaker.needsHelp = false;
    speaker.told = false;
    connection.doctor = null;
  });

  it("shows the doctor's advice even while the link reads ready, with nothing to press", () => {
    connection.doctor = { verdict: 'piano-off-usb', advice: 'Turn the piano off and on again.' };
    render(<PianoLinkBanner />);
    expect(screen.getByRole('alert')).toHaveTextContent('Turn the piano off and on again.');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says nothing while the doctor is still checking a failed probe', () => {
    connection.doctor = { verdict: 'checking', advice: null };
    const { container } = render(<PianoLinkBanner />);
    expect(container).toBeEmptyDOMElement();
  });

  it('stays out of the way while ready or making the initial connection', () => {
    const { container, rerender } = render(<PianoLinkBanner />);
    expect(container).toBeEmptyDOMElement();
    Object.assign(connection.health, { state: 'connecting', everReady: false });
    rerender(<PianoLinkBanner />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the one player-facing loss message and central Reconnect action', () => {
    connection.health.state = 'input-only';
    render(<PianoLinkBanner />);
    expect(screen.getByRole('alert')).toHaveTextContent('Piano connection lost. Your sound changes are saved.');
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
    expect(repairConnection).toHaveBeenCalledTimes(1);
  });

  it('does not claim a loss on a device that never had a piano', () => {
    Object.assign(connection.health, { state: 'offline', everReady: false });
    render(<PianoLinkBanner />);
    expect(screen.getByRole('alert')).toHaveTextContent('No piano connected.');
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(repairConnection).toHaveBeenCalledTimes(1);
  });

  it('uses shared repair progress, failure, and recovered messages', () => {
    connection.health.state = 'offline';
    connection.repair = { state: 'working', message: 'Repairing connection…' };
    const { rerender } = render(<PianoLinkBanner />);
    expect(screen.getByRole('button', { name: 'Reconnecting…' })).toBeDisabled();
    connection.repair = { state: 'failed', message: 'Piano did not reconnect in time.' };
    rerender(<PianoLinkBanner />);
    expect(screen.getByRole('alert')).toHaveTextContent('Piano did not reconnect in time.');
    connection.repair = { state: 'success', message: 'Piano reconnected — settings restored.' };
    rerender(<PianoLinkBanner />);
    expect(screen.getByRole('status')).toHaveTextContent('Piano reconnected — settings restored.');
  });

  it('says the speaker needs a grown-up when recovery gave up', () => {
    speaker.needsHelp = true;
    speaker.told = true;
    render(<PianoLinkBanner />);
    expect(screen.getByRole('status')).toHaveTextContent('Speaker needs help — a grown-up has been told');
    expect(screen.queryByRole('button')).toBeNull(); // nothing for a child to press
  });

  it('never claims a grown-up was told when the push did not go out', () => {
    speaker.needsHelp = true;
    speaker.told = false;
    render(<PianoLinkBanner />);
    expect(screen.getByRole('status')).toHaveTextContent('Speaker needs help — please tell a grown-up');
    expect(screen.getByRole('status')).not.toHaveTextContent('has been told');
  });

  it('a lost piano connection outranks the speaker message', () => {
    speaker.needsHelp = true;
    connection.health.state = 'offline';
    render(<PianoLinkBanner />);
    expect(screen.getByRole('alert')).toHaveTextContent('Piano connection lost.');
  });
});
