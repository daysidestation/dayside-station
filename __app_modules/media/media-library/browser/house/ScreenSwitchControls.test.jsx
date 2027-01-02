import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const screenOn = vi.fn();
const screenOff = vi.fn();
vi.mock('./houseApi.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, houseApi: { ...real.houseApi, screenOn: (...a) => screenOn(...a), screenOff: (...a) => screenOff(...a) } };
});
const recordLocal = vi.fn();
vi.mock('../cast/DispatchProvider.jsx', async () => {
  const React = await import('react');
  return { DispatchContext: React.createContext({ recordLocal: (...a) => recordLocal(...a) }) };
});

const { ScreenSwitchControls } = await import('./RowExtras.jsx');
const { HouseApiError } = await import('./houseApi.js');

const show = (switches) => render(<MantineProvider><ScreenSwitchControls deviceId="office" name="Office" switches={switches} /></MantineProvider>);

describe('ScreenSwitchControls', () => {
  beforeEach(() => { screenOn.mockReset(); screenOff.mockReset(); recordLocal.mockReset(); });

  it('shows nothing for a device the station does not switch', () => {
    const { container } = show(undefined);
    expect(container.querySelector('[data-testid="fleet-switches-office"]')).toBeNull();
  });

  it('names each screen when there are several, and turns the one pressed on', async () => {
    screenOn.mockResolvedValue({ ok: true, action: 'on', screen: { id: 'tv', name: 'TV' } });
    show([{ id: 'tv', name: 'TV', state: 'off' }, { id: 'screen', name: 'Tablet', state: 'on' }]);
    expect(screen.getByRole('button', { name: 'Turn on TV' })).toHaveTextContent('Turn on TV');
    expect(screen.getByRole('button', { name: 'Turn off Tablet' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on TV' }));
    await waitFor(() => expect(screenOn).toHaveBeenCalledWith('office', { screen: 'tv' }));
    await waitFor(() => expect(recordLocal).toHaveBeenCalledWith(expect.objectContaining({ phase: 'confirmed', command: { copy: { primary: 'Turned TV on', secondary: null } } })));
  });

  it("says the station's reason when Off answers ok:false, and does not claim the screen went off", async () => {
    screenOff.mockRejectedValue(new HouseApiError('Still being switched on. Try again in a moment.', { status: 200 }));
    show([{ id: 'tv', name: 'TV', state: 'on' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Turn off TV' }));
    await waitFor(() => expect(recordLocal).toHaveBeenCalledWith(expect.objectContaining({
      phase: 'failed', command: { copy: { primary: "Couldn't turn TV off", secondary: 'Still being switched on. Try again in a moment.' } },
    })));
  });
});
