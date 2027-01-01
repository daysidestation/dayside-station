import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { StoppedPartway } from './StoppedPartway.jsx';

vi.mock('../household/useItemVerbs.jsx', () => ({ useItemVerbs: () => ({ run: vi.fn(), overlays: null }) }));

const preference = 'media.devices.stopped-partway';
const data = { items: [1, 2].map(n => ({
  contentId: `plex:${n}`, title: `Film ${n}`, reason: 'unfinished', type: 'movie',
  spots: [{ deviceId: 'here', playhead: 3000, duration: 3600, open: true }],
})) };
const shelf = (carryOn, room = 2) => (
  <StoppedPartway carryOn={carryOn} room={room} playing={false} now={new Map()}
    deviceFor={id => ({ id, isLocal: true })} />
);
const cards = () => screen.getByTestId('fleet-partway').querySelectorAll('.fleet-cards > li');

function setTablet(matches) {
  vi.spyOn(window, 'matchMedia').mockImplementation(media => ({
    media, matches, addEventListener() {}, removeEventListener() {},
  }));
}

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem(preference);
});

it('reserves one card after an empty visit and keeps both late arrivals through a failed refresh', () => {
  localStorage.setItem(preference, '0');
  const { rerender } = render(shelf({ loading: true }), { wrapper: MantineProvider });
  expect(cards()).toHaveLength(1);
  expect(cards()[0].closest('[aria-hidden="true"]')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  rerender(shelf({ data }));
  expect(screen.getAllByTestId(/^fleet-partway-plex:/)).toHaveLength(2);
  rerender(shelf({ data, loading: true }));
  expect(screen.getByText('Film 1')).toBeInTheDocument();
  rerender(shelf({ data, error: new Error('offline') }));
  expect(screen.getByText('Film 2')).toBeInTheDocument();
});

it('caps the remembered count by room through failure, retries, and releases confirmed empty content', () => {
  setTablet(false);
  localStorage.setItem(preference, '3');
  const reload = vi.fn();
  const { rerender } = render(shelf({ loading: true }), { wrapper: MantineProvider });
  expect(cards()).toHaveLength(2);
  rerender(shelf({ error: new Error('offline'), reload }));
  expect(cards()).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(reload).toHaveBeenCalledOnce();
  rerender(shelf({ data: { items: [] } }));
  expect(cards()).toHaveLength(0);
  expect(screen.queryByText('Stopped partway')).toBeNull();
});

it('claims no room when the playing cards fill the page', () => {
  const { rerender } = render(shelf({ loading: true }, 0), { wrapper: MantineProvider });
  expect(screen.queryByTestId('fleet-partway')).toBeNull();
  rerender(shelf({ data }, 0));
  expect(screen.queryByTestId('fleet-partway')).toBeNull();
});

it('keeps the tablet row after a delayed empty answer but skips it for a known empty shelf', () => {
  setTablet(true);
  const empty = { data: { items: [] } };
  const { rerender, unmount } = render(shelf({ loading: true }, 3), { wrapper: MantineProvider });
  rerender(shelf(empty, 3));
  expect(cards()[0].closest('.ds-slot__held[aria-hidden="true"]')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Stopped partway' })).toBeNull();
  unmount();
  render(shelf(empty, 3), { wrapper: MantineProvider });
  expect(cards()).toHaveLength(0);
});

it.each(['positive', 'empty'])('holds a cached empty tablet row when revalidation returns %s', result => {
  setTablet(true);
  localStorage.setItem(preference, '0');
  const cached = { data: { items: [] }, loading: false };
  const { rerender } = render(shelf({ ...cached, revalidating: true }), { wrapper: MantineProvider });
  const held = () => screen.getByTestId('fleet-partway').querySelector('.ds-slot__held[aria-hidden="true"] .fleet-card');
  expect(held()).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  rerender(shelf({ data: result === 'empty' ? cached.data : data, revalidating: false }));
  if (result === 'empty') expect(held()).toBeTruthy();
  else expect(screen.getAllByTestId(/^fleet-partway-plex:/)).toHaveLength(2);
});
