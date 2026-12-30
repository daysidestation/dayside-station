// The canvas is one scroller for every page: a page reached afresh starts at
// its top, and Back puts a page where it was left.
import React from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { page } = vi.hoisted(() => ({ page: (name) => () => <div data-testid={`page-${name}`} /> }));
vi.mock("../browse/HomeView.jsx", () => ({ HomeView: page('home') }));
vi.mock("../browse/HistoryView.jsx", () => ({ HistoryView: page('history') }));
vi.mock("../browse/BrowseView.jsx", () => ({ BrowseView: page('browse') }));
vi.mock("../browse/DetailView.jsx", () => ({ DetailView: page('detail') }));
vi.mock("../browse/DisplaysView.jsx", () => ({ DisplaysView: page('displays') }));
vi.mock("../browse/DisplayView.jsx", () => ({ DisplayView: page('display') }));
vi.mock("../browse/ReadView.jsx", () => ({ ReadView: page('read') }));
vi.mock("./NowPlayingView.jsx", () => ({ NowPlayingView: page('nowPlaying') }));
vi.mock("./FleetView.jsx", () => ({ FleetView: page('fleet') }));
vi.mock("./PeekPanel.jsx", () => ({ PeekPanel: page('peek') }));
vi.mock("../house/ScreenAdminView.jsx", () => ({ ScreenAdminView: page('screens') }));
vi.mock("../house/RoutineHistoryView.jsx", () => ({ RoutineHistoryView: page('routines') }));
vi.mock("../house/PhoneKeepsView.jsx", () => ({ PhoneKeepsView: page('phone-keeps') }));

import { Canvas } from "./Canvas.jsx";
import { NavProvider, useNav } from "./NavProvider.jsx";

let nav;
function Probe() { nav = useNav(); return null; }
const canvas = () => screen.getByTestId('media-canvas');
const scrollTo = (top) => { canvas().scrollTop = top; fireEvent.scroll(canvas()); };

beforeEach(() => {
  window.history.replaceState(null, '', '/library');
  render(<NavProvider><Probe /><Canvas /></NavProvider>);
});

it('opens a page at its top, and Back returns to where the page before was left', async () => {
  scrollTo(300);
  act(() => nav.push('item', { contentId: 'plex:1' }));
  expect(canvas().scrollTop).toBe(0);
  scrollTo(120);
  act(() => nav.pop());
  await waitFor(() => expect(screen.getByTestId('page-home')).toBeInTheDocument());
  expect(canvas().scrollTop).toBe(300);
});

it.each(['/library/nowhere', '/library/catalog/shelf-name', '/library/on-display/arrange', '/library?view=nope'])('%s is a page that says so', (address) => {
  window.history.replaceState(null, '', address);
  cleanup();
  render(<MantineProvider><NavProvider><Canvas /></NavProvider></MantineProvider>);
  expect(screen.getByTestId('not-found')).toHaveTextContent(address);
});

it('pressing the lit entry again goes to the top of its page', () => {
  scrollTo(300);
  act(() => nav.goToArea('today'));
  expect(canvas().scrollTop).toBe(0);
});
