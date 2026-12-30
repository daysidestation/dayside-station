import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

let snapshot; let reading = null; const fleet = { activities: new Map() };
vi.mock('./fleet/useFleetContext.js', () => ({ useFleetContext: () => fleet }));
vi.mock('./fleet/useOpenDocument.js', () => ({ useOpenDocument: () => reading }));
vi.mock('./controller/useSessionController.js', () => ({ useSessionController: () => ({ snapshot }) }));
vi.mock('./fleet/useDevice.js', () => ({ useDevice: () => ({ device: { id: 'office-tv', name: 'Office TV' }, entry: null }) }));
vi.mock('./peek/usePeek.js', () => ({ usePeek: () => ({ enterPeek() {}, exitPeek() {} }) }));
vi.mock('./shell/LocalPlaybackOutcomes.jsx', () => ({ LocalPlaybackOutcomes: () => null }));
vi.mock('./cast/DispatchProgressTray.jsx', () => ({ DispatchProgressTray: () => null }));
vi.mock('./shell/TransportBar.jsx', () => ({ TransportBar: ({ volumeOnly }) => <p>{volumeOnly ? 'volume' : 'transport'}</p> }));
vi.mock('./shell/SeekBar.jsx', () => ({ SeekBar: () => <p>seek</p> }));
vi.mock('./shell/ReadingControls.jsx', () => ({ ReadingControls: ({ deviceId }) => <p>pages on {deviceId}</p> }));
vi.mock('./shell/QueuePanel.jsx', () => ({ EmbeddedQueue: () => null }));

const { EmbeddedPlaybackStatus } = await import('./EmbeddedPlaybackStatus.jsx');

it('controls the pages of a document in place of the transport, and the transport for anything else', () => {
  snapshot = { currentItem: { title: 'Kaziranga' } };
  reading = { pages: { first: 125, last: 125 } };
  const { rerender } = render(<EmbeddedPlaybackStatus target="office-tv" setTarget={() => {}} />);
  expect(screen.getByText('pages on office-tv')).toBeTruthy();
  expect(screen.queryByText('transport')).toBeNull();
  snapshot = { currentItem: { title: 'A film' } };
  reading = null;
  rerender(<EmbeddedPlaybackStatus target="office-tv" setTarget={vi.fn()} />);
  expect(screen.getByText('transport')).toBeTruthy();
  expect(screen.queryByText(/pages on/)).toBeNull();
});

it('gives a game its own end and the volume, and no clock or transport', () => {
  snapshot = { sessionId: 's1', currentItem: { contentId: 'arcade:gb/sample', title: 'Sample Game' } };
  reading = null;
  fleet.activities = new Map([['office-tv', { status: { reachable: true }, activities: [{ id: 'g1', schema: 'game.session', version: 1, primary: true, payload: { gameId: 'arcade:gb/sample', title: 'Sample Game' }, contexts: [
    { schema: 'controlTarget', version: 1, payload: { activityId: 'g1', actions: [] } },
    { schema: 'controls', version: 1, payload: { activityId: 'g1', items: [{ id: 'save-and-stop', label: 'Save and stop', confirm: true }] } }] }] }]]);
  render(<EmbeddedPlaybackStatus target="office-tv" setTarget={() => {}} />);
  expect(screen.getByRole('button', { name: 'Save and stop' })).toBeTruthy();
  expect(screen.getByText('volume')).toBeTruthy();
  expect(screen.queryByText('transport')).toBeNull();
  expect(screen.queryByText('seek')).toBeNull();
  fleet.activities = new Map();
});

it('lets the dispatch tray own pending and failed sends until playback starts', () => {
  snapshot = {};
  reading = null;
  const view = <EmbeddedPlaybackStatus activeOnly target="office-tv" setTarget={vi.fn()} />;
  const { rerender } = render(view);
  expect(screen.queryByText('Waiting for playback')).toBeNull();
  snapshot = { currentItem: { title: 'A lecture' } };
  rerender(<EmbeddedPlaybackStatus activeOnly target="office-tv" setTarget={vi.fn()} />);
  expect(screen.getByText('A lecture')).toBeTruthy();
});
