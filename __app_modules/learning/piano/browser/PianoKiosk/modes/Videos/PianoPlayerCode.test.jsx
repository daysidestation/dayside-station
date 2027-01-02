// @vitest-environment dayside-dom
import { createRef, StrictMode } from 'react';
import { render, screen, act } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import PianoPlayerCode from './PianoPlayerCode.jsx';

const pending = vi.hoisted(() => Promise.withResolvers());
const info = vi.hoisted(() => vi.fn());
vi.mock('../../../../../../../frontend/src/lib/chunkReload.js', () => ({ importWithLocalRecovery: () => pending.promise }));
vi.mock('../../../../../../../frontend/src/lib/ui/createAppLogger.js', () => ({ createAppLogger: () => ({ info }) }));

it('keeps independent clocks for simultaneous stages and resolves synchronously on a warm mount', async () => {
  const stage = ready => <StrictMode>
    <PianoPlayerCode ready={ready}>{Player => <Player />}</PianoPlayerCode>
  </StrictMode>;
  const ready = createRef();
  const closed = render(stage(createRef()));
  const active = render(stage(ready));
  expect(ready.current).toBe(false);
  closed.unmount();
  await act(async () => pending.resolve({ default: () => <div>Ready</div> }));
  expect(screen.getByText('Ready')).toBeTruthy();
  expect(ready.current).toBe(true);
  active.unmount();
  expect(ready.current).toBe(false);
  render(stage(createRef()));
  expect(screen.getByText('Ready')).toBeTruthy();
  const events = info.mock.calls.filter(([event]) => event === 'ui.loading.complete').map(([,data]) => data);
  expect(events.map(e => e.outcome)).toEqual(['cancelled', 'loaded']);
  expect(new Set(events.map(e => e.waitId)).size).toBe(2);
  expect(events.every(e => e.waitType === 'code' && !e.missing)).toBe(true);
});
