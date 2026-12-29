// frontend/src/modules/Media/shell/Dock.test.jsx
// The header row: brand, search box (tablet and up), where it plays, the house
// indicator (tablet and up), gear. A phone has three things in one row; its
// way into search is the bottom bar (MediaAppShell.phoneSearch.test.jsx).
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { CastTargetProvider, CAST_TARGET_KEY } from "../cast/CastTargetProvider.jsx";
import { useCastTarget } from "../cast/useCastTarget.js";

const { lifecycleReset } = vi.hoisted(() => ({ lifecycleReset: vi.fn() }));

// Settings leads to screen admin / routine history through the nav stack.
vi.mock("./NavProvider.jsx", () => ({ useNav: () => ({ push: () => {} }) }));
vi.mock("../search/MediaContentSearch.jsx", () => ({
  MediaContentSearch: () => <div data-testid="media-content-search-stub" />,
}));
const { compact } = vi.hoisted(() => ({ compact: { value: false } }));
vi.mock('@/lib/ui/useCompactViewport.js', () => ({ useCompactViewport: () => compact.value }));
vi.mock("./FleetIndicator.jsx", () => ({
  FleetIndicator: () => <div data-testid="fleet-indicator-stub" />,
}));
vi.mock("../search/DestinationControl.jsx", () => ({
  DestinationControl: ({ stacked }) => <div data-testid="destination-control-stub" data-stacked={stacked ? 'yes' : 'no'} />,
}));
vi.mock("../controller/useSessionController.js", () => ({
  useSessionController: () => ({ lifecycle: { reset: lifecycleReset } }),
}));
const { identity } = vi.hoisted(() => ({ identity: { firstUse: false } }));
vi.mock("../identity/useClientIdentity.js", () => ({
  useClientIdentity: () => ({ name: 'Browser test', deviceId: 'browser:test', rename: vi.fn(), completeFirstUse: vi.fn(), firstUse: identity.firstUse }),
}));
vi.mock("../fleet/useFleetContext.js", () => ({
  useFleetContext: () => ({ devices: [] }),
}));

import { Dock } from "./Dock.jsx";

function AimProbe() {
  const { targetIds } = useCastTarget();
  return <span data-testid="aim-probe">{targetIds.join(',') || 'This device'}</span>;
}

function renderDock(props = {}) {
  return render(
    <MantineProvider>
      <CastTargetProvider>
        <Dock {...props} />
        <AimProbe />
      </CastTargetProvider>
    </MantineProvider>
  );
}

beforeEach(() => {
  compact.value = false;
  identity.firstUse = false;
  vi.clearAllMocks();
  localStorage.clear();
});

describe('Dock', () => {
  it('desktop: the search box, the house indicator and the gear', () => {
    renderDock();
    expect(screen.getByTestId('settings-menu-trigger')).toBeInTheDocument();
    expect(screen.getByTestId('media-content-search-stub')).toBeInTheDocument();
    expect(screen.getByTestId('fleet-indicator-stub')).toBeInTheDocument();
  });

  it('desktop: "Plays on" is its own control after the search box, outside it, with the first-use hint on it', () => {
    compact.value = false;
    renderDock();
    const search = screen.getByTestId('media-content-search-stub');
    const control = screen.getByTestId('destination-control-stub');
    expect(control).toHaveAttribute('data-stacked', 'no');
    expect(search.contains(control)).toBe(false);
    // Right after the search box in the row.
    expect(search.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(control.closest('.media-destination-anchor')).not.toBeNull();
  });

  it('phone: where it plays and the gear, with no search entry and no house indicator', () => {
    compact.value = true;
    renderDock();
    const header = within(screen.getByTestId('media-dock'));
    const control = header.getByTestId('destination-control-stub');
    expect(control).toHaveAttribute('data-stacked', 'yes');
    expect(control.compareDocumentPosition(header.getByTestId('settings-menu-trigger')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(header.queryByTestId('fleet-indicator-stub')).toBeNull();
    expect(header.queryByRole('button', { name: /search/i })).toBeNull();
  });

  it('phone: the naming card points at the destination control', () => {
    compact.value = true;
    identity.firstUse = true;
    renderDock();
    expect(screen.getByTestId('first-use-card')).toBeInTheDocument();
    expect(screen.getByTestId('destination-control-stub').parentElement).toHaveClass('media-destination-anchor');
    expect(screen.getByTestId('destination-control-stub').parentElement).toHaveAttribute('aria-controls');
  });

  it('Start fresh defaults to returning the shared aim to This device', async () => {
    localStorage.setItem(CAST_TARGET_KEY, JSON.stringify({
      mode: 'transfer', targetIds: ['office'], activityAt: Date.now(),
    }));
    renderDock();

    expect(screen.getByTestId('aim-probe')).toHaveTextContent('office');
    fireEvent.click(screen.getByTestId('settings-menu-trigger'));
    fireEvent.click(await screen.findByTestId('settings-reset-session'));
    expect(await screen.findByLabelText(/return aim to this device/i)).toBeChecked();
    fireEvent.click(await screen.findByRole('button', { name: 'Start fresh', exact: true }));

    expect(lifecycleReset).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('aim-probe')).toHaveTextContent('This device');
  });

  it('Start fresh can retain a remote aim when returning it locally is unchecked', async () => {
    localStorage.setItem(CAST_TARGET_KEY, JSON.stringify({
      mode: 'transfer', targetIds: ['office'], activityAt: Date.now(),
    }));
    renderDock();

    fireEvent.click(screen.getByTestId('settings-menu-trigger'));
    fireEvent.click(await screen.findByTestId('settings-reset-session'));
    fireEvent.click(await screen.findByLabelText(/return aim to this device/i));
    fireEvent.click(await screen.findByRole('button', { name: 'Start fresh', exact: true }));

    expect(lifecycleReset).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('aim-probe')).toHaveTextContent('office');
  });

  it('cancelling Start fresh leaves the local session and shared aim unchanged', async () => {
    localStorage.setItem(CAST_TARGET_KEY, JSON.stringify({
      mode: 'transfer', targetIds: ['office'], activityAt: Date.now(),
    }));
    renderDock();

    fireEvent.click(screen.getByTestId('settings-menu-trigger'));
    fireEvent.click(await screen.findByTestId('settings-reset-session'));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel', exact: true }));

    expect(lifecycleReset).not.toHaveBeenCalled();
    expect(screen.getByTestId('aim-probe')).toHaveTextContent('office');
  });
});
