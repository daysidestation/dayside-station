import React from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

vi.mock('../shell/NavProvider.jsx', () => ({ useNav: () => ({ push: vi.fn(), goToArea: vi.fn() }) }));
import { FindSection } from './FindSection.jsx';

const FILMS = { key: 'films', label: 'Films', icon: 'video', action: { kind: 'search', scopeKey: 'films' } };
const NONE = [];
const page = (props) => <MantineProvider><FindSection areas={NONE} {...props} /></MantineProvider>;
const slot = () => document.querySelector('[data-job="Find"]');
beforeEach(() => localStorage.clear());

it('holds its lines while the areas are read, and gives the height up when there are none', () => {
  const view = render(page({ resource: { data: null, loading: true } }));
  expect(slot().querySelectorAll('.home-find-line')).toHaveLength(3);
  // The height a reader has seen.
  slot().style.minHeight = '132px';
  slot().dataset.reserved = 'true';
  view.rerender(page({ resource: { data: {}, loading: false } }));
  expect(slot()).toHaveAttribute('data-outcome', 'empty');
  expect(slot().style.minHeight).toBe('');
  expect(slot()).toBeEmptyDOMElement();
  expect(screen.getByTestId('home-browse')).toBeInTheDocument();
});

it('holds nothing for a household that had no areas last time', () => {
  localStorage.setItem('media.home.find', '0');
  render(page({ resource: { data: null, loading: true } }));
  expect(slot()).toBeEmptyDOMElement();
});

it('areas that could not be read say so with Retry', () => {
  const reload = vi.fn();
  render(page({ resource: { data: null, loading: false, error: new Error('down'), reload } }));
  expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load Find');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(reload).toHaveBeenCalledTimes(1);
});

it('remembers how many lines there were', () => {
  render(page({ areas: [FILMS], resource: { data: {} } }));
  expect(screen.getByTestId('home-find-films')).toBeInTheDocument();
  expect(localStorage.getItem('media.home.find')).toBe('1');
});
