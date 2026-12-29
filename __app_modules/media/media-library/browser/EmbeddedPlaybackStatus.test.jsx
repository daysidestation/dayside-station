import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

let snapshot; let reading = null;
vi.mock('./fleet/useOpenDocument.js', () => ({ useOpenDocument: () => reading }));
vi.mock('./controller/useSessionController.js', () => ({ useSessionController: () => ({ snapshot }) }));
vi.mock('./fleet/useDevice.js', () => ({ useDevice: () => ({ device: { id: 'office-tv', name: 'Office TV' }, entry: null }) }));
vi.mock('./peek/usePeek.js', () => ({ usePeek: () => ({ enterPeek() {}, exitPeek() {} }) }));
vi.mock('./shell/LocalPlaybackOutcomes.jsx', () => ({ LocalPlaybackOutcomes: () => null }));
vi.mock('./cast/DispatchProgressTray.jsx', () => ({ DispatchProgressTray: () => null }));
vi.mock('./shell/TransportBar.jsx', () => ({ TransportBar: () => <p>transport</p> }));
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
