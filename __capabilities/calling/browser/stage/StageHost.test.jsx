// @vitest-environment jsdom
import { useEffect, useState } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import bus from '../../../../frontend/src/services/WebSocketService.js';
import { CallSession, CallStage, useCallStage } from '../session.mjs';
import { emptyStage } from '../../portable/stageLedger.mjs';

vi.mock('../useCallLine.js', () => ({ useCallLine: () => ({ live: true }) }));
vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../../frontend/src/services/WebSocketService.js', () => ({
  default: { sendEphemeral: vi.fn(() => true), subscribe: vi.fn(() => vi.fn()), onStatusChange: vi.fn(() => vi.fn()) },
}));

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); });

const item = { opening: 'first', provider: 'test', id: '1', title: 'Counter' };
function Counter({ live, place, leading, onMove, compact }) {
  const [count, setCount] = useState(0);
  return <>
    <button onClick={() => setCount(n => n + 1)}>{live} {count}</button>
    <button disabled={!leading} onClick={() => onMove({ step: place.step + 1 })}>{compact ? 'small' : 'large'} {place.step}</button>
    <video />
  </>;
}

function Room({ extra }) {
  const { stage } = useCallStage();
  return <>
    <video aria-label="Local" /><video aria-label="Remote" />
    <main><CallStage active={stage.way === 'app'} compact /></main>
    <aside>{stage.way === 'shell' && <CallStage />}</aside>
    {extra && <footer><CallStage /></footer>}
  </>;
}

function setup(overrides = {}) {
  const started = vi.fn(), stopped = vi.fn();
  const providers = new Map([['test', {
    compact: true, start: () => ({ step: 0 }), readPlace: ({ step }) => ({ step }),
    useLive(current, options) {
      useEffect(() => {
        started(current.opening);
        return () => stopped(current.opening);
      }, [current, options]);
      return options.end;
    },
    View: Counter, ...overrides,
  }]]);
  let stage = { ...emptyStage, item, lead: 'called' };
  const lease = { callId: 'test', topic: 'call', detail: { answer: 'drop-in' }, stage };
  const tree = extra => <CallSession lease={lease} providers={providers}><Room extra={extra} /></CallSession>;
  const view = render(tree(false));
  const receive = bus.subscribe.mock.calls[0][1];
  const update = patch => {
    stage = { ...stage, ...patch, number: stage.number + 1 };
    act(() => receive({ callId: lease.callId, type: 'stage.now', payload: structuredClone(stage) }));
  };
  return { ...view, started, stopped, update, extra: enabled => view.rerender(tree(enabled)) };
}

it('keeps a single live view across away, focus, shell and app, and closes each opening once', () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const { container, getByText, started, stopped, update, unmount } = setup();
  const button = getByText('called 0');
  fireEvent.click(button);
  fireEvent.click(getByText('small 0'));
  expect(bus.sendEphemeral).toHaveBeenCalledWith(expect.objectContaining({
    type: 'stage.change', payload: { do: 'place', opening: 'first', place: { step: 1 } },
  }));
  expect(getByText('small 1').disabled).toBe(false);
  update({ size: 'away' });
  expect(button.closest('[inert]')).toBeTruthy();
  expect(getByText(/^(small|large) 1$/).disabled).toBe(true);
  expect(stopped).not.toHaveBeenCalled();
  update({ size: 'full', layout: 'focus', way: 'shell' });
  expect(button.closest('[inert]')).toBeNull();
  expect(container.querySelector('aside button')).toBe(button);
  expect(getByText('large 1').disabled).toBe(false);
  play.mockClear();
  update({ way: 'app' });
  expect(play).toHaveBeenCalledOnce();
  expect(container.querySelector('main button')).toBe(button);
  expect(getByText('called 1')).toBe(button);
  expect(started).toHaveBeenCalledOnce();
  update({ item: { ...item, opening: 'second' }, lead: 'caller' });
  expect(stopped).toHaveBeenCalledExactlyOnceWith('first');
  expect(getByText('called 0')).not.toBe(button);
  expect(getByText('small 0').disabled).toBe(true);
  update({ item: null });
  expect(container.querySelector('main > div').childElementCount).toBe(0);
  unmount();
  expect(stopped.mock.calls).toEqual([['first'], ['second']]);
});

it('returns the same view to the previous slot when an overlapping slot leaves', () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new Error('autoplay blocked'));
  const { container, extra, getByText, started } = setup();
  const button = getByText('called 0');
  extra(true);
  expect(container.querySelector('footer button')).toBe(button);
  extra(false);
  expect(container.querySelector('main button')).toBe(button);
  expect(started).toHaveBeenCalledOnce();
});

it.each(['readData', 'start', 'readPlace', 'useLive', 'View'])('isolates a broken %s and recovers on the next opening', method => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const error = new Error('private provider details');
  const expected = event => { if (event.error === error) event.preventDefault(); };
  window.addEventListener('error', expected);
  onTestFinished(() => window.removeEventListener('error', expected));
  const fail = vi.fn(() => { throw error; });
  const { getByRole, getByLabelText, update, queryByRole } = setup({ [method]: fail });
  if (method === 'readPlace') update({ place: { step: 1 } });
  expect(fail).toHaveBeenCalled();
  expect(getByRole('alert').textContent).not.toContain('private provider details');
  expect(getByLabelText('Local')).toBeTruthy();
  expect(getByLabelText('Remote')).toBeTruthy();
  fail.mockImplementation(() => ({ readData: {}, start: { step: 0 }, readPlace: { step: 1 }, View: 'Recovered' })[method]);
  update({ item: { ...item, opening: 'next' }, place: null });
  expect(queryByRole('alert')).toBeNull();
});

it('keeps the same live view through a rejected place until the next valid copy', () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const { getByRole, getByText, queryByRole, started, stopped, update } = setup({
    readPlace({ step }) {
      if (step < 0) throw new Error('bad step');
      return { step };
    },
  });
  const button = getByText('called 0');
  fireEvent.click(button);
  update({ place: { step: 1 } });
  expect(getByText('small 1').disabled).toBe(false);
  update({ place: { step: -1 } });
  expect(getByRole('alert')).toBeTruthy();
  expect(button.closest('[hidden][inert]')).toBeTruthy();
  expect(getByText('small 1').disabled).toBe(true);
  expect(stopped).not.toHaveBeenCalled();
  update({ place: { step: 2 } });
  expect(queryByRole('alert')).toBeNull();
  expect(getByText('called 1')).toBe(button);
  expect(getByText('small 2').disabled).toBe(false);
  expect(started).toHaveBeenCalledOnce();
});
