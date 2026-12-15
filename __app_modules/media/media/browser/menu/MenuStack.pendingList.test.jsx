import { render, screen, fireEvent } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import React from 'react';
import { MenuNavigationProvider } from "../../../../../__capabilities/screen-host/browser/menu-context.mjs";
import { ScreenOverlayProvider } from "../../../../../__capabilities/screen-host/browser/overlays/ScreenOverlayProvider.jsx";
import MenuStack from "./MenuStack.jsx";

// The menu view shows its list's title and offers the one item a source opens.
vi.mock("./Menu.jsx", () => ({
  TVMenu: ({ list, onSelect }) => (
    <div>
      <p data-testid="title">{typeof list === 'object' ? list.title : list}</p>
      <button type="button" onClick={() => onSelect({ title: 'Source', list: { contentId: 'source:s' } })}>open source</button>
      <button type="button" onClick={() => onSelect({ title: 'Video', play: { contentId: 'fake:video' } })}>play video</button>
    </div>
  ),
  KeypadMenu: () => null,
}));
vi.mock("./PlexMenuRouter.jsx", () => ({ PlexMenuRouter: () => null }));
vi.mock("../surround-host.mjs", () => ({ default: ({ children }) => <>{children}</> }));
vi.mock("../playback.mjs", () => ({ default: ({ clear }) => <button type="button" onClick={clear}>close player</button>, PlayerOverlayLoading: () => null }));

it('asks a source again on a backoff while its list is on its way, and shows it when it arrives', async () => {
  const menu = { id: 'source:s/old', title: 'Fallback', pendingList: true, items: [] };
  let answers = 0;
  const controller = {
    navigate: vi.fn(async () => menu),
    reloadPending: vi.fn(async () => {
      answers += 1;
      if (answers < 2) return null;
      for (const key of Object.keys(menu)) delete menu[key];
      Object.assign(menu, { id: 'source:s/new', title: 'Tonight', items: [] });
      return menu;
    }),
    cancel: vi.fn(),
    activityStart: vi.fn(),
    returnMenuId: () => null,
  };
  const resolveMenuSource = async (contentId) => ({ contentId, controller });
  render(
    <MenuNavigationProvider>
      <ScreenOverlayProvider>
        <MenuStack rootMenu={{ title: 'Root', items: [] }} resolveMenuSource={resolveMenuSource} pendingListRetryMs={[20]} />
      </ScreenOverlayProvider>
    </MenuNavigationProvider>
  );
  fireEvent.click(screen.getByText('open source'));
  expect(await screen.findByText('Fallback')).toBeTruthy();
  expect(await screen.findByText('Tonight', {}, { timeout: 2000 })).toBeTruthy();
  expect(controller.reloadPending).toHaveBeenCalledTimes(2);
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(controller.reloadPending).toHaveBeenCalledTimes(2);
});

it('after an activity on a pending source returns, it goes on asking and shows the list when it arrives', async () => {
  const menu = { id: 'source:s/old', title: 'Fallback', pendingList: true, items: [] };
  let arrived = false;
  const controller = {
    navigate: vi.fn(async () => menu),
    // The return refresh asks at the address the source was opened with: still pending.
    refresh: vi.fn(async () => menu),
    reloadPending: vi.fn(async () => {
      if (!arrived) return null;
      for (const key of Object.keys(menu)) delete menu[key];
      Object.assign(menu, { id: 'source:s/new', title: 'Tonight', items: [] });
      return menu;
    }),
    cancel: vi.fn(),
    activityStart: vi.fn(),
    returnMenuId: () => null,
  };
  const resolveMenuSource = async (contentId) => ({ contentId, controller });
  render(
    <MenuNavigationProvider>
      <ScreenOverlayProvider>
        <MenuStack rootMenu={{ title: 'Root', items: [] }} resolveMenuSource={resolveMenuSource} pendingListRetryMs={[20]} />
      </ScreenOverlayProvider>
    </MenuNavigationProvider>
  );
  fireEvent.click(screen.getByText('open source'));
  expect(await screen.findByText('Fallback')).toBeTruthy();
  fireEvent.click(screen.getByText('play video'));
  const close = await screen.findByText('close player');
  const asked = controller.reloadPending.mock.calls.length;
  await new Promise((resolve) => setTimeout(resolve, 100));
  // Nothing is asked while the activity is on screen.
  expect(controller.reloadPending).toHaveBeenCalledTimes(asked);
  arrived = true;
  fireEvent.click(close);
  expect(await screen.findByText('Tonight', {}, { timeout: 2000 })).toBeTruthy();
  expect(controller.refresh).toHaveBeenCalledTimes(1);
});
