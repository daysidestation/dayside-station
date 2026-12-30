import React from 'react';
import { expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SearchSkeletonRows } from './SearchSkeletonRows.jsx';

it('holds a picture and two lines for each result, and says the wait once', () => {
  render(<SearchSkeletonRows rows={3} />);
  const rows = screen.getAllByTestId('search-skeleton-row');
  expect(rows).toHaveLength(3);
  for (const row of rows) {
    expect(row).toHaveAttribute('aria-hidden', 'true');
    expect(row.querySelectorAll('.ds-skeleton-line')).toHaveLength(2);
    // Sized with the text, so large text makes a large shape.
    expect(row.querySelector('.ds-skeleton').style.height).toBe('2.75rem');
  }
  expect(screen.getByTestId('search-skeleton')).toHaveAttribute('aria-busy', 'true');
  expect(screen.getByRole('status')).toHaveTextContent('Searching…');
});
