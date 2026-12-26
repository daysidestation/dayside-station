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
import { createAckRouter } from "../peek/ackRouter.js";
import { createIntentStore } from "../peek/intent.js";
import { createRemoteSessionController } from "../peek/RemoteSessionController.js";
import { ReadingControls } from "./ReadingControls.jsx";

const T0 = Date.parse('2026-12-26T12:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const PLACE = { page: 5, pages: [5], pageCount: 128, range: null, zoom: 1, fit: 'page', layout: 'single' };
let fleetStore; let ackRouter; let intents; let http; let ctl; let capabilities;

const receive = (reading, extra = {}) => fleetStore.receive({
  deviceId: 'office', ts: iso(Date.now()),
  snapshot: { sessionId: 's1', state: 'paused', position: 0, currentItem: { contentId: 'komga:1', title: 'Magazine' }, ...(reading ? { reading: { ...PLACE, ...reading } } : {}) },
  ...extra,
});
const report = (reading, extra) => act(() => { receive(reading, extra); });
const bodies = () => http.mock.calls.map(([, { commandId, ...body }]) => body);
const settle = (n, reply) => act(async () => {
  ackRouter.resolve({ commandId: `cmd-${n}`, ok: true, appliedAt: iso(Date.now()), ...reply });
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
});
const button = (name) => screen.getByRole('button', { name });
const none = (name) => expect(screen.queryByRole('button', { name })).toBeNull();
const key = (name, target = document.body) => fireEvent.keyDown(target, { key: name });

function Mounted(props) {
  const registry = { byId: new Map([['fleet:office', { id: 'fleet:office', capabilities }]]) };
  return (
    <FleetContext.Provider value={{ store: fleetStore, devices: [{ id: 'office', name: 'Office' }], registry }}>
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
  capabilities = null;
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

  it('draws every control for a screen whose capabilities are unknown', () => {
    render(<Mounted />);
    for (const name of ['Previous page', 'Next page', 'Zoom in', 'Zoom out', 'Fit to width', 'Automatic layout', 'Single page', 'Two pages', 'Close document']) button(name);
    expect(screen.getByTestId('reading-place')).toHaveTextContent('5 / 128');
  });

  it('draws only what the screen says it takes', () => {
    capabilities = { reading: ['turn'] };
    receive({ zoom: 2 });
    render(<Mounted />);
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Previous page', 'Next page']);
    expect(screen.getByTestId('reading-place')).toHaveTextContent('5 / 128');
    expect(screen.queryByTestId('reading-zoom')).toBeNull();
  });

  it('counts within the article, and shows both pages of a spread', () => {
    receive({ range: [4, 12] });
    render(<Mounted />);
    expect(screen.getByTestId('reading-article')).toHaveTextContent('2 of 9');
    expect(screen.getByTestId('reading-place')).toHaveTextContent('5 / 128');
    report({ page: 12, pages: [12, 13], range: [4, 12], layout: 'double' });
    expect(screen.getByTestId('reading-article')).toHaveTextContent('9 of 9');
    expect(screen.getByTestId('reading-place')).toHaveTextContent('12–13 / 128');
    report({ page: 40, pages: [40], range: [4, 12] });
    expect(screen.queryByTestId('reading-article')).toBeNull();
  });

  it('Next sends one turn, shows the page at once, and settles on the report', async () => {
    render(<Mounted />);
    fireEvent.click(button('Next page'));
    expect(bodies()).toEqual([{ action: 'turn', to: 'next' }]);
    expect(screen.getByTestId('reading-place')).toHaveTextContent('6 / 128');
    await settle(1);
    report({ page: 6, pages: [6] });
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
    receive({ page: 1, pages: [1], zoom: 4 });
    render(<Mounted />);
    expect(button('Previous page')).toBeDisabled();
    expect(button('Zoom in')).toBeDisabled();
    report({ page: 127, pages: [127, 128], layout: 'double', zoom: 1 });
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
    capabilities = { reading: ['turn'] };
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
