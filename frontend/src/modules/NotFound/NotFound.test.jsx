import React from 'react';
import { expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import NotFound from './NotFound.jsx';

it('says nothing is here and links home', () => {
  render(<NotFound />);
  expect(screen.getByText('There is nothing at this address')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Go to Home' })).toHaveAttribute('href', '/home');
});
