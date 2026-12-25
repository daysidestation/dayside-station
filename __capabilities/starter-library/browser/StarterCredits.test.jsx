import React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import StarterCredits from './StarterCredits.jsx';

afterEach(cleanup);

const licenseUrl = 'https://creativecommons.org/licenses/by/4.0/';
const own = id => ({ assetId: id, editionId: id + '-v1', attribution: 'Example contributors', source: 'Made for this library',
  license: 'CC-BY-4.0', licenseUrl, changes: null });

it('names a shared author, source and licence once', () => {
  render(<StarterCredits records={['notes', 'question', 'answers'].map(own)} />);
  expect(screen.getAllByText('Example contributors')).toHaveLength(1);
  expect(screen.getByRole('link', { name: 'CC-BY-4.0' })).toHaveAttribute('href', licenseUrl);
  expect(screen.getByText('Example contributors').closest('[data-asset-ids]').dataset.assetIds).toBe('notes question answers');
  expect(screen.queryByText(/-v1/)).toBeNull();
});

it('keeps every author, source, licence and further line', () => {
  render(<StarterCredits records={[
    { ...own('page-1'), attribution: 'First illustrator', source: 'https://files.example.test/scan-1.pdf', sourceUri: 'https://www.example.test/book/', license: 'PUBLIC-DOMAIN',
      licenseUrl: null, publicDomainBasis: 'Published in 1904.', notices: ['A notice'], changes: 'Scanned.' },
    { ...own('page-2'), attribution: 'First illustrator', source: 'https://files.example.test/scan-2.pdf', sourceUri: 'https://www.example.test/book/', license: 'PUBLIC-DOMAIN',
      licenseUrl: null, publicDomainBasis: 'Published in 1904.', attributionParties: ['A second party'], previousChanges: ['Cleaned.'], changes: 'Typed out.' },
    { ...own('film'), sourceUri: 'https://example.test/film' }, own('notes'), { ...own('old'), license: 'CC-BY-3.0' },
  ]} />);
  const entries = [...screen.getByRole('region', { name: 'Credits' }).children];
  expect(entries).toHaveLength(4);
  const book = within(entries[0]);
  for (const line of ['Published in 1904.', 'A notice', 'A second party', 'Cleaned.', 'Scanned.', 'Typed out.']) {
    expect(book.getAllByText(line)).toHaveLength(1);
  }
  expect(book.getByRole('link', { name: 'example.test/book' })).toHaveAttribute('href', 'https://www.example.test/book/');
});

it('links only web addresses', () => {
  render(<StarterCredits records={[{ ...own('notes'), sourceUri: 'javascript:alert(1)' }]} />);
  expect(screen.queryByRole('link', { name: /Made for|alert/ })).toBeNull();
  expect(screen.getByText('Made for this library')).toBeVisible();
});
