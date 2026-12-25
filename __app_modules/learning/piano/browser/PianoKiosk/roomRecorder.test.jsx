import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RoomRecorderControl from './RoomRecorderControl.jsx';
import { useRoomRecording } from './roomRecorder.js';
import { clockTime } from './clockTime.js';

vi.mock('./pianoPageTools.js', () => ({ inDaysideShell: () => Boolean(window.dayside) }));

let app;
const status = () => ({ ok: true, recording: app.recording, waiting: app.waiting ?? 0, ...(app.recording ? { id: 'r', elapsedMs: 65_000, level: 0.5 } : {}), ...(app.last ? { last: app.last } : {}) });
function Header() { return <span>{useRoomRecording() ? 'on air' : 'idle'}</span>; }

beforeEach(() => {
  vi.useFakeTimers();
  app = { recording: false, calls: [] };
  window.dayside = { deviceId: 'piano', piano: { recorder: (action) => {
    if (action !== 'status') app.calls.push(action);
    if (app.refuse && action === 'start') return { ok: false, recording: false, error: app.refuse };
    if (action === 'start') app.recording = true;
    if (action === 'stop') { app.recording = false; app.last = { id: 'r', reason: 'stopped' }; }
    return status();
  } } };
});
afterEach(() => { vi.useRealTimers(); delete window.dayside; });

describe('the room recorder', () => {
  it('starts and stops from the settings, and the header knows', () => {
    render(<><Header /><RoomRecorderControl open /></>);
    expect(screen.getByText('idle')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Record the room/ }));
    expect(screen.getByText('on air')).toBeTruthy();
    expect(screen.getByText('Recording for 1:05')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Stop recording/ }));
    expect(screen.getByText('idle')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Studio');
    expect(app.calls).toEqual(['start', 'stop']);
  });

  it('shows one that was already running when the page loaded, and notices one that ends by itself', () => {
    app.recording = true;
    render(<><Header /><RoomRecorderControl open={false} /></>);
    expect(screen.getByText('on air')).toBeTruthy();
    app.recording = false;
    app.last = { id: 'r', reason: 'time_limit' };
    act(() => { vi.advanceTimersByTime(4100); });
    expect(screen.getByText('idle')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('six hour');
  });

  it('says why it could not start', () => {
    app.refuse = 'storage_low';
    render(<RoomRecorderControl open />);
    fireEvent.click(screen.getByRole('button', { name: /Record the room/ }));
    expect(screen.getByRole('status').textContent).toBe('The tablet is too full to record.');
  });

  it('is not there in a browser, or in an app from before the recorder', () => {
    window.dayside.piano = {};
    const { container } = render(<RoomRecorderControl open />);
    expect(container.textContent).toBe('');
  });

  it('writes hours only when there are any', () => {
    expect([clockTime(0), clockTime(65_900), clockTime(3_725_000)]).toEqual(['0:00', '1:05', '1:02:05']);
  });
});
