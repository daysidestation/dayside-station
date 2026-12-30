import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import FilmPicture from './FilmPicture.jsx';

const session = vi.hoisted(() => ({ current: null }));
vi.mock('../controller/useSessionController.js', () => ({ useSessionController: () => session.current }));

const config = { setPicture: vi.fn(async () => {}), setFit: vi.fn(async () => {}) };
const mount = (reports) => {
  session.current = { controller: { config }, snapshot: { currentItem: { contentId: 'plex:1' }, config: reports } };
  localStorage.clear(); vi.clearAllMocks();
  return render(<MantineProvider><FilmPicture deviceId="tv" name="Study" cover="/cover.jpg" otherwise={<p>Plain</p>}><h2>Bees</h2></FilmPicture></MantineProvider>);
};
const whole = { zoom: 1, x: 0.5, y: 0.5 };

it('is the plain heading on a screen that reports no picture', () => {
  mount({ fit: 'fit' });
  expect(screen.getByText('Plain')).toBeTruthy();
});

it('zooms, fills the screen and goes back to the whole picture', async () => {
  mount({ fit: 'fit', picture: whole });
  expect(screen.getByRole('button', { name: 'Whole picture' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
  expect(screen.getByTestId('page-frame')).toBeTruthy();
  await waitFor(() => expect(config.setPicture).toHaveBeenCalledWith({ zoom: 1.5, x: 0.5, y: 0.5 }));
  fireEvent.click(screen.getByRole('button', { name: 'Fill the screen' }));
  expect(config.setFit).toHaveBeenCalledExactlyOnceWith('zoom');
  fireEvent.click(screen.getByRole('button', { name: 'Whole picture' }));
  await waitFor(() => expect(config.setPicture).toHaveBeenLastCalledWith(whole));
  expect(config.setFit).toHaveBeenCalledTimes(1);
});

it('says when the screen did not follow', async () => {
  mount({ picture: whole });
  expect(screen.queryByRole('button', { name: 'Fill the screen' })).toBeNull();
  config.setPicture.mockRejectedValueOnce(new Error('late'));
  fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
  await screen.findByText('Study did not follow. Press again.');
  expect(screen.queryByTestId('page-frame')).toBeNull();
});
