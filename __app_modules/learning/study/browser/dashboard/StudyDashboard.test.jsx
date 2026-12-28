// @vitest-environment dayside-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RouteLeaveGuard } from '@/lib/RouteLeaveGuard.jsx';
import { AppThemeProvider } from '@/lib/ui';
import { defaultLayout } from './defaultLayout.js';
import { StudyShell } from '../StudyApp.jsx';

vi.mock('../playback/StudyPlayback.jsx', () => ({ StudyPlayback: ({ children }) => children }));
vi.mock('../Watchlist.jsx', () => ({ default: ({ tile }) => <span>{tile.list} {tile.format}</span> }));
vi.mock('./useStudySource.js', () => ({ refreshStudySource: vi.fn() }));
afterEach(cleanup);

const sources = [{ name: 'family', title: 'Family', kind: 'scripture', paced: true },
  { name: 'audio', title: 'Audio course', kind: 'media' }];
function board(server, save, available = sources) {
  return <MemoryRouter><RouteLeaveGuard><AppThemeProvider pack="health">
    <StudyShell scope={{ household: 'home', owner: 'alice' }} sources={available} server={server} save={save} />
  </AppThemeProvider></RouteLeaveGuard></MemoryRouter>;
}

it('binds repeated watchlists independently through the shared editor', async () => {
  let server = { revision: 'one', layout: defaultLayout(['audio']), status: 'custom' };
  const save = vi.fn(async draft => (server = { ...server, revision: 'two', layout: draft.present.layout }));
  const view = render(board(server, save));
  const click = name => fireEvent.click(screen.getByRole('button', { name }));
  click('Study settings');
  click('Add Watchlist');
  expect(screen.getByLabelText('Watchlist').value).toBe('family');
  click('Add Watchlist');
  fireEvent.change(screen.getByLabelText('Format'), { target: { value: 'progress' } });
  click('Save');
  await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());
  view.unmount();
  render(board(server, save));
  expect(screen.getByText('family compact')).toBeTruthy();
  expect(screen.getByText('family progress')).toBeTruthy();
  expect(screen.queryByLabelText('Watchlist')).toBeNull();
});

it('keeps the binding without revealing a revoked title', () => {
  const server = { revision: 'one', layout: defaultLayout(['family']), status: 'custom' };
  const view = render(board(server));
  expect(screen.getByText('family compact')).toBeTruthy();
  view.rerender(board(server, undefined, sources.slice(1)));
  expect(screen.getByText('Watchlist unavailable')).toBeTruthy();
  expect(screen.queryByText('Family')).toBeNull();
  expect(server.layout.tabs[0].tiles.w1.list).toBe('family');
});
