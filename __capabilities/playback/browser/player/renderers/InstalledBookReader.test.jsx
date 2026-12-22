import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { pictureBookFixture } from '../../../../../tests/_fixtures/starter-library/picturePacks.mjs';
import PagedReader from './PagedReader.jsx';

const { pack, files, records } = pictureBookFixture();
const item = pack.items[0];
const manifestAsset = item.assets.find(asset => asset.role === 'manifest');
const manifestUrl = '/api/v1/starter-library/books/' + manifestAsset.sha256 + '/' + encodeURIComponent(item.alias);
const assetUrl = asset => '/api/v1/starter-library/assets/' + asset.id + '/' + asset.sha256;
const pageAssets = item.assets.filter(asset => ['cover', 'page'].includes(asset.role));
const manifest = {
  title: item.metadata.title, totalPages: 2, credits: records,
  pages: pageAssets.map((asset, i) => ({
    index: i + 1, url: assetUrl(asset), label: 'Page ' + (i + 1),
    description: files.get('description-' + (i + 1) + '.txt').toString(),
    transcript: files.get('text-' + (i + 1) + '.txt').toString(),
  })),
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function openBook({ readManifest = () => manifest, deniedAsset, outsideControl } = {}) {
  const fetchLocal = vi.fn(async url => {
    if (url === manifestUrl) {
      const current = readManifest();
      return current ? Response.json(current) : new Response(null, { status: 404 });
    }
    const page = pageAssets.find(asset => assetUrl(asset) === url);
    if (!page) throw new Error('Unexpected request ' + url);
    return page === deniedAsset ? new Response(null, { status: 404 })
      : new Response(files.get(page.path), { headers: { 'Content-Type': page.mime } });
  });
  vi.stubGlobal('fetch', fetchLocal);
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn(() => 'blob:reviewed-picture');
    static revokeObjectURL = vi.fn();
  });
  render(<>
    {outsideControl && <button type="button">Outside reader</button>}
    <PagedReader contentId={item.alias} initialData={{ manifestUrl, totalPages: 2 }} />
  </>);
  return fetchLocal;
}

it('turns installed pages and handles a revoked page', async () => {
  const fetchLocal = openBook({ deniedAsset: pageAssets[1] });
  expect(await screen.findByRole('img', { name: 'Green and cream stripes.' })).toBeVisible();
  expect(screen.getByText('Page 1 of 2')).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  expect(await screen.findByText('Page unavailable')).toBeVisible();
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.queryByText('Green')).toBeNull();
  expect(fetchLocal.mock.calls.map(([url]) => url)).toEqual([
    manifestUrl, assetUrl(pageAssets[0]), manifestUrl, assetUrl(pageAssets[1]),
  ]);
});

it('shows reviewed text, credits, and ordered keyboard and button controls', async () => {
  const fetchLocal = openBook();
  expect(await screen.findByRole('img', { name: 'Green and cream stripes.' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  expect(screen.getByText('Green')).toBeVisible();
  fireEvent.click(screen.getByText('Credits'));
  expect(screen.getByText('Synthetic Media Workshop, swatch-1-v1')).toBeVisible();
  expect(screen.getByText('Synthetic Media Workshop, swatch-text-1-v1')).toBeVisible();

  fireEvent.keyDown(screen.getByRole('button', { name: 'Next page' }), { key: 'ArrowRight' });
  expect(await screen.findByRole('img', { name: 'Purple and cream stripes.' })).toBeVisible();
  expect(screen.getByText('Page 2 of 2')).toBeVisible();
  expect(screen.getByText('Purple')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
  expect(await screen.findByRole('img', { name: 'Green and cream stripes.' })).toBeVisible();
  expect(fetchLocal.mock.calls.every(([url, options]) =>
    url.startsWith('/api/v1/starter-library/') && options.cache === 'no-store' && options.redirect === 'error')).toBe(true);
});

it('removes the open illustration, text and credits when the station stops serving the book', async () => {
  let available = true;
  openBook({ readManifest: () => available ? manifest : null });
  expect(await screen.findByRole('img', { name: 'Green and cream stripes.' })).toBeVisible();
  available = false;
  await act(async () => fireEvent(window, new Event('focus')));
  expect(await screen.findByText('Page unavailable')).toBeVisible();
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.queryByText('Green')).toBeNull();
  expect(screen.queryByText('Credits')).toBeNull();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:reviewed-picture');
});

it('rejects unapproved image addresses before making a request', async () => {
  const fetchLocal = openBook({ readManifest: () => ({
    ...manifest, pages: [{ ...manifest.pages[0], url: 'https://example.invalid/image.png' }, manifest.pages[1]],
  }) });
  expect(await screen.findByText('Page unavailable')).toBeVisible();
  expect(fetchLocal.mock.calls.map(([url]) => url)).toEqual([manifestUrl]);
});

it('leaves unrelated focus alone when a page turn is triggered without focusing the controls', async () => {
  openBook({ outsideControl: true });
  expect(await screen.findByRole('img', { name: 'Green and cream stripes.' })).toBeVisible();
  const outside = screen.getByRole('button', { name: 'Outside reader' });
  outside.focus();
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  expect(await screen.findByRole('img', { name: 'Purple and cream stripes.' })).toBeVisible();
  expect(outside).toHaveFocus();
});
