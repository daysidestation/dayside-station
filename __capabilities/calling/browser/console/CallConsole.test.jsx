// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createContext } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

const now = vi.hoisted(() => ({}));
vi.mock('@/lib/ui', () => ({ Button: ({ tone, variant, density, ...props }) => <button type="button" {...props} /> }));
vi.mock('../session/CallSession.jsx', () => ({ Call: createContext(null), Report: createContext(null), CallSession: ({ children }) => children, useCall: () => now.call, useCallReport: () => now.report }));
vi.mock('../session/CallMediaElements.jsx', () => ({ CallMediaElements: () => null }));
vi.mock('../stage/CallStage.jsx', () => ({ CallStage: () => <div data-testid="stage" />, useCallStage: () => now.stage, Stage: createContext(null) }));
import CallConsole from './CallConsole.jsx';

const providers = new Map([['book', { words: { name: 'Book' }, start: () => ({}), readPlace: () => ({}) }]]);
const report = more => ({ answered: true, camera: true, mic: true, cameraFailed: false, voice: true, app: null, way: 'shell', places: { main: true, compact: false }, canShell: true, levels: [], ...more });
beforeEach(() => {
  now.call = { live: true, answered: true, camera: {}, microphone: {}, canSwitchMicrophone: true, finish: vi.fn(), switchCamera: vi.fn(), switchMicrophone: vi.fn() };
  now.report = { report: report(), setLevel: vi.fn() };
  now.stage = { stage: { item: null, size: 'beside', layout: 'side-by-side', way: 'app', lead: 'caller' }, item: null, place: null, change: vi.fn(() => true), move: vi.fn() };
});
afterEach(() => vi.clearAllMocks());
const show = children => <CallConsole place={{ id: 'gym', name: 'Gym' }} calls={{}} providers={providers} onDone={() => {}}>{children}</CallConsole>;
const pressed = name => screen.getByRole('button', { name }).getAttribute('aria-pressed');
const where = () => screen.queryByRole('group', { name: 'Where the call shows' });

it('shows the layout the station accepted, and asks for another', () => {
  render(show());
  expect(pressed('Side by side')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'One large' }));
  expect(now.stage.change).toHaveBeenCalledWith({ do: 'show', layout: 'focus' });
  expect(pressed('One large')).toBe('false');
  expect(where()).toBeNull();
});

it('offers the app or the full call only while the screen can do both, and shows what it does', () => {
  now.report.report = report({ app: 'fitness', way: 'app', places: { main: false, compact: true } });
  const { rerender } = render(show());
  expect(within(where()).getByRole('button', { name: 'In Fitness' }).getAttribute('aria-pressed')).toBe('true');
  // The app draws the faces its own way.
  expect(screen.queryByRole('button', { name: 'Side by side' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Full call' }));
  expect(now.stage.change).toHaveBeenCalledWith({ do: 'show', way: 'shell' });
  expect(pressed('Full call')).toBe('false');

  now.report = { ...now.report, report: report({ app: 'fitness', way: 'app', places: { main: true, compact: true }, canShell: false }) };
  rerender(show());
  expect(where()).toBeNull();
  expect(screen.getByText('In Fitness')).toBeTruthy();

  now.report = { ...now.report, report: report() };
  rerender(show());
  expect(where()).toBeNull();
  expect(pressed('Side by side')).toBe('true');
});

it('opens only what the other screen has room for, and says so', () => {
  now.report.report = report({ app: 'chess', way: 'app', places: { main: false, compact: true }, canShell: false });
  const children = vi.fn(() => null);
  const small = new Map([...providers, ['timer', { ...providers.get('book'), compact: true }]]);
  render(<CallConsole place={{ id: 'gym', name: 'Gym' }} calls={{}} providers={small} onDone={() => {}}>{children}</CallConsole>);
  const open = item => { let sent; act(() => { sent = children.mock.lastCall[0].open(item); }); return sent; };
  expect(open({ provider: 'book', id: 'x', title: 'X' })).toBe(false);
  expect(now.stage.change).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toBe('In Chess, that screen has no room for this now.');
  expect(open({ provider: 'timer', id: 'x', title: 'X' })).toBe(true);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('hands what is open, and the way to open more, to what it is given', () => {
  const children = vi.fn(() => null);
  render(show(children));
  const { open, answered } = children.mock.lastCall[0];
  expect(answered).toBe(true);
  expect(open({ provider: 'gone', id: 'x', title: 'X' })).toBe(false);
  expect(open({ provider: 'book', id: 'x', title: 'X' })).toBe(true);
  expect(now.stage.change).toHaveBeenCalledWith({ do: 'open', item: expect.objectContaining({ provider: 'book', id: 'x' }) });
});
