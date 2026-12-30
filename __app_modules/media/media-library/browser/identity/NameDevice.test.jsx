// RQ-RELY-12 (RELY.14a): one line asks a device nobody has named for its name. It covers nothing, waits for
// Today to load, opens the form Settings has, and "Not now" is kept with its date.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const wide = vi.hoisted(() => ({ value: false }));
vi.mock('@mantine/hooks', async (load) => ({ ...(await load()), useMediaQuery: () => wide.value }));
vi.mock("../externalControl/useControlRegistration.js", () => ({ useControlRegistration: () => ({ ready: false }) }));
vi.mock("../fleet/useFleetContext.js", () => ({ useFleetContext: () => ({ devices: [{ id: 'den-tv', name: 'Den TV' }] }) }));

import { ClientIdentityProvider, NAME_DECLINED_KEY } from "./ClientIdentityProvider.jsx";
import { useClientIdentity } from "./useClientIdentity.js";
import { NameDeviceLine, suggestDeviceName } from "./NameDevice.jsx";

// The test DOM says it is driven by a program, which a person's browser does not.
const driven = (value) => Object.defineProperty(navigator, 'webdriver', { value, configurable: true });
const DAY = 24 * 60 * 60 * 1000;
let identity;
let api;
function Probe() { identity = useClientIdentity(); return null; }
const wrap = ({ settled = true } = {}) => {
  const view = render(<MantineProvider><ClientIdentityProvider api={api}><Probe />
    <header><NameDeviceLine place="header" /></header><main><NameDeviceLine place="page" /><p>Today</p></main></ClientIdentityProvider></MantineProvider>);
  if (settled) act(() => identity.markHomeSettled());
  return view;
};

beforeEach(() => {
  driven(false);
  localStorage.clear();
  wide.value = false;
  api = {
    announceScreen: vi.fn(async () => ({ screen: null })),
    renameScreen: vi.fn(async (id, { name }) => ({ screen: { id, name, room: null }, routines: [] })),
    setScreenRoom: vi.fn(async (id, room) => ({ screen: { id, name: 'X', room } })),
  };
});
afterEach(() => { cleanup(); delete navigator.webdriver; });

describe('naming this device', () => {
  it('suggests a name from the kind of device', () => {
    expect(suggestDeviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe('iPhone');
    expect(suggestDeviceName('Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari')).toBe('Android phone');
    expect(suggestDeviceName('Mozilla/5.0 (Linux; Android 13; SM-X200) Safari')).toBe('Android tablet');
    expect(suggestDeviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('Mac');
  });

  it('takes no space over the page content: one line of the page, or of the header where that has room', () => {
    wrap();
    const line = screen.getByTestId('first-use-card');
    expect(line.parentElement.tagName).toBe('MAIN');
    expect(document.querySelector('[role="dialog"], .mantine-Popover-dropdown')).toBeNull();
    cleanup();
    wide.value = true;
    wrap();
    expect(screen.getByTestId('first-use-card').parentElement.tagName).toBe('HEADER');
  });

  it('keeps its room but says nothing until Today has loaded', () => {
    wrap({ settled: false });
    expect(screen.getByTestId('first-use-card')).toHaveAttribute('data-waiting');
    act(() => identity.markHomeSettled());
    expect(screen.getByTestId('first-use-card')).not.toHaveAttribute('data-waiting');
  });

  it('declining stores the date and is not asked again within 30 days', () => {
    wrap();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByTestId('first-use-card')).toBeNull();
    expect(Math.abs(Date.now() - Date.parse(localStorage.getItem(NAME_DECLINED_KEY)))).toBeLessThan(5000);
    for (const [days, asked] of [[0, false], [29, false], [31, true]]) {
      cleanup();
      localStorage.setItem(NAME_DECLINED_KEY, new Date(Date.now() - days * DAY).toISOString());
      wrap();
      expect(!!screen.queryByTestId('first-use-card'), `${days} days`).toBe(asked);
    }
  });

  it('never asks a browser a program drives', () => {
    driven(true);
    wrap();
    expect(screen.queryByTestId('first-use-card')).toBeNull();
  });

  it('saves the suggested name as it stands, and does not ask again', async () => {
    wrap();
    fireEvent.click(screen.getByTestId('first-use-open'));
    expect(await screen.findByTestId('first-use-name')).toHaveValue(suggestDeviceName());
    expect(screen.getByTestId('first-use-intro')).toHaveTextContent('Things you play go to the device named at the top of the page. Tap its name to change it.');
    fireEvent.click(screen.getByTestId('first-use-save'));
    await waitFor(() => expect(api.renameScreen).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ name: suggestDeviceName() })));
    await waitFor(() => expect(screen.queryByTestId('first-use-card')).toBeNull());
    expect(localStorage.getItem(NAME_DECLINED_KEY)).toBeNull();
  });

  it('closing the form is no answer: the line stays', async () => {
    wrap();
    fireEvent.click(screen.getByTestId('first-use-open'));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByTestId('first-use-name')).toBeNull());
    expect(screen.getByTestId('first-use-card')).toBeInTheDocument();
  });
});
