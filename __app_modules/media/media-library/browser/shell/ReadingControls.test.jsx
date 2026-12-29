// The controls for a document open on another screen. Real fleet store, ack
// router, intent store and controller; only the HTTP is stubbed. Mounted with
// no panel round it, as another page mounts it.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

vi.mock("../logging/mediaLog.js", () => {
  const stub = new Proxy({}, { get: (t, k) => (t[k] ??= vi.fn()) });
  return { default: stub, mediaLog: stub };
});

import { FleetContext } from "../fleet/FleetProvider.jsx";
import { PeekContext } from "../peek/PeekContext.js";
import { createFleetStore } from "../fleet/fleetStore.js";
import { documentOf } from "../fleet/openDocument.js";
import { readingActivity } from "../fleet/openDocument.testkit.js";
import { createAckRouter } from "../peek/ackRouter.js";
import { createIntentStore, intentWords } from "../peek/intent.js";
import { createRemoteSessionController } from "../peek/RemoteSessionController.js";
import { ReadingControls } from "./ReadingControls.jsx";

const T0 = Date.parse('2026-12-26T12:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
let fleetStore; let ackRouter; let intents; let http; let ctl;

const receive = (reading, extra = {}) => {
  fleetStore.receive({
    deviceId: 'office', ts: iso(Date.now()),
    snapshot: { sessionId: 's1', state: 'paused', position: 0, currentItem: { contentId: 'komga:1', title: 'Magazine' } }, ...extra,
  });
  fleetStore.receiveDocument('office', documentOf({ activities: reading ? [readingActivity(reading)] : [] }));
};
const report = (reading, extra) => act(() => { receive(reading, extra); });
const bodies = () => http.mock.calls.map(([, { commandId, ...body }]) => body);
const settle = (n, reply) => act(async () => {
  ackRouter.resolve({ commandId: `cmd-${n}`, ok: true, appliedAt: iso(Date.now()), ...reply });
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
});
const button = (name) => screen.getByRole('button', { name });
const none = (name) => expect(screen.queryByRole('button', { name })).toBeNull();
const key = (name, target = document.body) => fireEvent.keyDown(target, { key: name });

function Mounted({ access = null, takes = null, ...props }) {
  const registry = { byId: new Map([['fleet:office', { id: 'fleet:office', capabilities: takes && { reading: takes } }]]) };
  return (
    <FleetContext.Provider value={{ store: fleetStore, devices: [{ id: 'office', name: 'Office' }], activityAccess: access, registry }}>
      <PeekContext.Provider value={{ getController: (id) => (id === 'office' ? ctl : null), intents }}>
        <ReadingControls deviceId="office" {...props} />
        <input aria-label="Elsewhere" />
      </PeekContext.Provider>
    </FleetContext.Provider>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  fleetStore = createFleetStore();
  ackRouter = createAckRouter();
  intents = createIntentStore({ fleetStore, nameOf: () => 'Office' });
  http = vi.fn(async () => ({ ok: true }));
  let n = 0;
  ctl = createRemoteSessionController({ deviceId: 'office', fleetStore, ackRouter, http, intentStore: intents, randomUuid: () => `cmd-${++n}` });
  receive({});
});
afterEach(() => { ctl.destroy(); intents.destroy(); vi.useRealTimers(); });

describe('ReadingControls', () => {
  it('draws nothing while no document is open', () => {
    receive(null);
    render(<Mounted />);
    expect(screen.queryByTestId('reading-controls')).toBeNull();
  });

  describe('with a document on the screen whose pages cannot be read', () => {
    beforeEach(() => {
      fleetStore.receive({ deviceId: 'office', ts: iso(Date.now()), snapshot: { sessionId: 's1', state: 'paused', position: 0,
        currentItem: { contentId: 'komga:1', title: 'Magazine', format: 'readable_paged' } } });
      fleetStore.receiveDocument('office', undefined);
    });

    it('says a refused account cannot see the page, still turns it, and can ask again', () => {
      const access = { denied: new Set(['office']), retry: vi.fn() };
      render(<Mounted hotkeys access={access} />);
      expect(screen.getByRole('status')).toHaveTextContent("This account can't see which page Office is on");
      key('ArrowRight');
      fireEvent.click(button('Previous page'));
      expect(bodies()).toEqual([{ action: 'turn', to: 'next' }, { action: 'turn', to: 'prev' }]);
      fireEvent.click(button('Retry'));
      expect(access.retry).toHaveBeenCalledExactlyOnceWith('office');
    });

    it('asks a signed-out viewer to sign in', () => {
      render(<Mounted access={{ denied: new Set(), signedOut: new Set(['office']), retry: vi.fn() }} />);
      expect(screen.getByRole('status')).toHaveTextContent('Sign in to see which page Office is on');
      button('Sign in');
      none('Retry');
    });

    it('closes the document without reading its pages, and counts it done when the session shows none', async () => {
      render(<Mounted access={{ denied: new Set(), signedOut: new Set(['office']), retry: vi.fn() }} />);
      fireEvent.click(button('Close document'));
      expect(bodies()).toEqual([{ action: 'close' }]);
      act(() => vi.advanceTimersByTime(400));
      expect(screen.getByTestId('reading-words')).toHaveTextContent('Closing the document on Office…');
      await settle(1);
      act(() => fleetStore.receive({ deviceId: 'office', ts: iso(Date.now()), snapshot: { sessionId: 's1', state: 'idle', position: 0, currentItem: null } }));
      expect(screen.queryByTestId('reading-unknown')).toBeNull();
      expect(intents.view('office', 'reading:close').showIntent).toBe(false);
      act(() => vi.advanceTimersByTime(60_000));
      expect(intentWords(intents.view('office', 'reading:close'))).toBeNull();
    });

    it('waits for the page, then shows it', () => {
      render(<Mounted access={{ denied: new Set(), retry: vi.fn() }} />);
      expect(screen.getByRole('status')).toHaveTextContent('Waiting for Office to say which page it is on');
      none('Retry');
      act(() => fleetStore.receiveDocument('office', documentOf({ activities: [readingActivity()] })));
      expect(screen.getByTestId('reading-place')).toHaveTextContent('5 / 128');
    });
  });

  it('leaves out what the screen says it does not take', () => {
    render(<Mounted takes={['turn', 'close']} />);
    button('Next page');
    button('Close document');
    for (const name of ['Zoom in', 'Fit to width', 'Automatic layout']) none(name);
  });

  it('draws every control the activity lists', () => {
    render(<Mounted />);
    for (const name of ['Previous page', 'Next page', 'Zoom in', 'Zoom out', 'Fit to width', 'Automatic layout', 'Single page', 'Two pages', 'Close document']) button(name);
    expect(screen.getByTestId('reading-place')).toHaveTextContent('5 / 128');
  });

  it('draws only what the activity lists', () => {
    receive({ zoom: 2, actions: ['turn'] });
    render(<Mounted />);
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Previous page', 'Next page']);
    expect(screen.getByTestId('reading-place')).toHaveTextContent('5 / 128');
    expect(screen.queryByTestId('reading-zoom')).toBeNull();
  });

  it('names the article, and shows both pages of a spread', () => {
    receive({ label: 'Kaziranga' });
    render(<Mounted />);
    expect(screen.getByTestId('reading-article')).toHaveTextContent('Kaziranga');
    expect(screen.getByTestId('reading-place')).toHaveTextContent('5 / 128');
    report({ pages: [12, 13], layout: 'double' });
    expect(screen.getByTestId('reading-place')).toHaveTextContent('12–13 / 128');
    expect(screen.queryByTestId('reading-article')).toBeNull();
  });

  it('shows the place without buttons to somebody who may not control the screen', () => {
    receive({ actions: null });
    render(<Mounted />);
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(screen.getByTestId('reading-place')).toHaveTextContent('5 / 128');
  });

  it('Next sends one turn, shows the page at once, and settles on the report', async () => {
    render(<Mounted />);
    fireEvent.click(button('Next page'));
    expect(bodies()).toEqual([{ action: 'turn', to: 'next' }]);
    expect(screen.getByTestId('reading-place')).toHaveTextContent('6 / 128');
    await settle(1);
    report({ pages: [6, 6] });
    expect(screen.getByTestId('reading-place')).toHaveTextContent('6 / 128');
    expect(screen.queryByTestId('reading-words')).toBeNull();
  });

  it('a refused turn returns to the reported page and says so', async () => {
    render(<Mounted />);
    fireEvent.click(button('Next page'));
    await settle(1, { ok: false, code: 'NOT_APPLIED', error: 'no' });
    expect(screen.getByTestId('reading-place')).toHaveTextContent('5 / 128');
    expect(screen.getByTestId('reading-words')).toHaveTextContent("Office didn't turn the page");
  });

  it('a refused pan, which has no value to show, still says so', async () => {
    receive({ zoom: 2 });
    render(<Mounted />);
    fireEvent.click(button('Pan down'));
    expect(bodies()).toEqual([{ action: 'pan', direction: 'down' }]);
    await settle(1, { ok: false, code: 'NOT_APPLIED', error: 'no' });
    expect(screen.getByTestId('reading-words')).toHaveTextContent("Office didn't move the page");
  });

  it('says a command was not sent when the server finds the screen offline', async () => {
    http.mockRejectedValueOnce(Object.assign(new Error('HTTP 409'), { status: 409, body: { code: 'DEVICE_OFFLINE' } }));
    render(<Mounted />);
    await act(async () => { fireEvent.click(button('Zoom in')); });
    expect(screen.getByTestId('reading-words')).toHaveTextContent('Not sent — device is offline');
  });

  it('shows the pan pad once the page is zoomed or fitted to the width', () => {
    render(<Mounted />);
    none('Pan up');
    report({ zoom: 1.5 });
    for (const name of ['Pan up', 'Pan down', 'Pan left', 'Pan right']) button(name);
    expect(screen.getByTestId('reading-zoom')).toHaveTextContent('150%');
    report({ zoom: 1 });
    none('Pan up');
    report({ fit: 'width' });
    button('Pan down');
    button('Fit to page');
  });

  it('a press at a limit is not offered', () => {
    receive({ pages: [1, 1], zoom: 4 });
    render(<Mounted />);
    expect(button('Previous page')).toBeDisabled();
    expect(button('Zoom in')).toBeDisabled();
    report({ pages: [127, 128], layout: 'double', zoom: 1 });
    expect(button('Next page')).toBeDisabled();
    expect(button('Zoom out')).toBeDisabled();
  });

  it('marks the layout asked for, then the one drawn', async () => {
    render(<Mounted />);
    expect(button('Single page')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Automatic layout'));
    expect(button('Automatic layout')).toHaveAttribute('aria-pressed', 'true');
    await settle(1);
    report({ layout: 'double', pages: [5, 6] });
    expect(button('Two pages')).toHaveAttribute('aria-pressed', 'true');
  });

  it('turns and zooms from the keyboard only where the page asks for it, and never from a field', () => {
    const page = render(<Mounted />);
    key('ArrowRight');
    expect(http).not.toHaveBeenCalled();
    page.rerender(<Mounted hotkeys />);
    key('ArrowRight', screen.getByLabelText('Elsewhere'));
    expect(http).not.toHaveBeenCalled();
    for (const name of ['ArrowRight', 'ArrowLeft', '+', '-']) key(name);
    expect(bodies()).toEqual([
      { action: 'turn', to: 'next' }, { action: 'turn', to: 'prev' }, { action: 'zoom', to: 'in' }, { action: 'zoom', to: 'out' },
    ]);
  });

  it('keys do only what the screen takes', () => {
    receive({ actions: ['turn'] });
    render(<Mounted hotkeys />);
    key('+');
    expect(http).not.toHaveBeenCalled();
  });

  it('waits, with a reason, while the screen is offline', () => {
    render(<Mounted hotkeys />);
    report({}, { reason: 'offline' });
    expect(button('Next page')).toBeDisabled();
    expect(screen.getByText('This device is offline')).toBeInTheDocument();
    key('ArrowRight');
    expect(http).not.toHaveBeenCalled();
  });
});
