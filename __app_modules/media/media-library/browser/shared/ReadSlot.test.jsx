// A read that was refused is not one that failed: signed out offers Sign in, not permitted says so,
// and neither has Retry. A sign-in reads again.
import React from 'react';
import { expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { notifySessionChange, setSessionUser } from '@/lib/auth.js';
import { phonePage } from '@/lib/phoneSignIn.js';
import { LoadErrorLine } from './LoadErrorLine.jsx';
import { ReadSlot, SignInProvider } from './ReadSlot.jsx';
import { SectionSlot } from './SectionSlot.jsx';
import { WaitSlot } from './waits.jsx';
import { cannotUse, refusalOf } from './refusal.js';

vi.mock('./SignInModal.jsx', () => ({ SignInModal: () => <div role="dialog">Sign in here</div> }));
const Shape = () => <p data-testid="shape">shape</p>;
const show = (node) => render(<MantineProvider>{node}</MantineProvider>);
const refused = (status) => Object.assign(new Error(`HTTP ${status}`), { status });

it('reads a 401 and a 403, and nothing else, as a refusal', () => {
  expect([401, 403, 404, 500].map((status) => refusalOf(refused(status)))).toEqual(['signed-out', 'not-permitted', null, null]);
  expect([refusalOf(null), refusalOf(new Error('down'))]).toEqual([null, null]);
  expect(cannotUse(refusalOf(refused(500)), 'Office TV')).toBeNull();
});

const SLOTS = {
  'a slot': (error, onRetry) => <ReadSlot name="this item" outcome="failed" error={error} placeholder={Shape} onRetry={onRetry} />,
  'a slot whose wait ends': (error, onRetry) => <WaitSlot name="this item" outcome="failed" error={error} placeholder={Shape} onRetry={onRetry} />,
  'a section': (error, reload) => <SectionSlot name="this item" resource={{ error, reload }} placeholder={Shape} />,
};
it.each(Object.entries(SLOTS))('%s draws signed out, not permitted and failed apart, each over its shape', (_name, slot) => {
  const read = vi.fn();
  const { rerender } = show(slot(refused(401), read));
  expect(screen.getByRole('alert')).toHaveTextContent(/^Sign in to see this itemSign in$/);
  expect(screen.getByTestId('shape')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  act(() => notifySessionChange());
  expect(read).toHaveBeenCalledTimes(1);
  rerender(<MantineProvider>{slot(refused(403), read)}</MantineProvider>);
  expect(screen.getByRole('alert')).toHaveTextContent(/^This browser can’t see this item$/);
  expect(screen.queryByRole('button')).toBeNull();
  rerender(<MantineProvider>{slot(refused(500), read)}</MantineProvider>);
  expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load this itemRetry');
  act(() => notifySessionChange());
  expect(read).toHaveBeenCalledTimes(1);
});

it('what is on the page stays when a later read is refused, and the line under it says so', () => {
  show(<ReadSlot name="the list" outcome="loaded" refreshFailed error={refused(403)} placeholder={Shape} onRetry={() => {}}>rows</ReadSlot>);
  expect(screen.getByText('rows')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(/^This browser can’t see the list$/);
});

it('the sign-in outlives the list it was asked from', () => {
  const App = ({ open }) => <MantineProvider><SignInProvider>{open && <ReadSlot name="the devices" outcome="failed" error={refused(401)} placeholder={Shape} />}</SignInProvider></MantineProvider>;
  const { rerender } = render(<App open />);
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  rerender(<App open={false} />);
  expect(screen.getByRole('dialog')).toBeInTheDocument();
});

it('a failed search says the same three things', () => {
  const again = vi.fn();
  const line = (error) => <LoadErrorLine kind="search" error={error} onRetry={again} />;
  const { rerender } = show(line({ kind: 'connection', status: 401 }));
  expect(screen.getByRole('alert')).toHaveTextContent('Sign in to see search resultsSign in');
  act(() => notifySessionChange());
  expect(again).toHaveBeenCalledTimes(1);
  rerender(<MantineProvider>{line({ kind: 'connection', status: 403 })}</MantineProvider>);
  expect(screen.getByRole('alert')).toHaveTextContent(/^This browser can’t see search results$/);
  rerender(<MantineProvider>{line({ kind: 'connection' })}</MantineProvider>);
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
});

it('names the account only where somebody is signed in, and the page itself where nobody is', () => {
  const words = () => cannotUse('not-permitted', 'Office TV');
  expect(words()).toBe('This browser can’t use Office TV');
  setSessionUser({ sub: 'pat' });
  try { expect(words()).toBe('This account can’t use Office TV'); } finally { setSessionUser(null); }
  window.dayside = { deviceId: 'phone' };
  try { expect(words()).toBe('This phone can’t use Office TV'); } finally { delete window.dayside; }
});

it('in the phone app a refused read offers Retry and never the sign-in: the app signs in by itself', async () => {
  window.dayside = { deviceId: 'phone' };
  const leave = phonePage();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ user: { sub: 'pat' } })));
  const read = vi.fn();
  try {
    render(<MantineProvider env="test"><ReadSlot name="the catalog" outcome="failed" error={{ status: 401 }} onRetry={read} /></MantineProvider>);
    expect(screen.getByText('Couldn’t load the catalog')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(read).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();
  } finally { leave(); vi.unstubAllGlobals(); setSessionUser(null); delete window.dayside; }
});
