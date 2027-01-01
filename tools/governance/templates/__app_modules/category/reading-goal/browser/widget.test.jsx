import React from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import ReadingGoal from './widget.mjs';

it('shows the reading goal without waiting for data', () => {
  render(<ReadingGoal />);
  expect(screen.getByText('Read for 15 minutes')).toBeInTheDocument();
});
