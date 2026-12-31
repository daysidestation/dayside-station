import { render, act, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { getActionBus, resetActionBus } from '../../../../../__capabilities/screen-host/browser/input/ActionBus.js';
import { ScreenOverlayProvider, useScreenOverlay } from '../../../../../__capabilities/screen-host/browser/overlays/ScreenOverlayProvider.jsx';
import { MenuNavigationProvider } from '../../../../../__capabilities/screen-host/browser/menu-context.mjs';
import { launches } from '../../generated/launches.mjs';
import { ScreenActionHandler } from './ScreenActionHandler.jsx';

vi.mock('../../../modules/AppContainer/AppContainer.jsx', async original => ({
  ...await original(), default: ({ open }) => <div data-testid="app">{String(open)}</div>,
}));
vi.mock('../../../../../__app_modules/media/media-library/browser/menu.mjs', () => ({ default: () => null }));
vi.mock('../../../../../__capabilities/playback/browser/player/Player.jsx', () => ({ default: () => null }));

const Probe = () => <span data-testid="call">{String(useScreenOverlay().callShowing)}</span>;
const open = menuId => {
  render(<MenuNavigationProvider><ScreenOverlayProvider><Probe /><ScreenActionHandler /></ScreenOverlayProvider></MenuNavigationProvider>);
  expect(screen.getByTestId('call')).toHaveTextContent('false');
  act(() => getActionBus().emit('menu:open', { menuId }));
  expect(screen.getByTestId('app')).toHaveTextContent(menuId);
};

describe('a live call on the screen', () => {
  beforeEach(() => resetActionBus());

  it.each(['visit/den-tv', 'videocall/den-tv'])('%s says that it is one', menuId => {
    open(menuId);
    expect(screen.getByTestId('call')).toHaveTextContent('true');
  });

  it('any other app does not', () => {
    open('webcam');
    expect(screen.getByTestId('call')).toHaveTextContent('false');
  });

  it('only the call apps are declared as calls', () => {
    expect(Object.keys(launches).filter(key => launches[key].call).sort()).toEqual(['videocall', 'visit']);
  });
});
