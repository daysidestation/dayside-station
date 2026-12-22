import React from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { VideoPlayer } from './VideoPlayer.jsx';

vi.mock('../lib/crtShaderSource.js', () => ({ loadCrtGeomSource: vi.fn().mockResolvedValue('shader') }));
vi.mock('../lib/crtRenderer.js', () => ({ createCrtRenderer: vi.fn(() => ({ supported: false, start: vi.fn(), destroy: vi.fn() })), CRT_GEOM_PRESET: {}, DEFAULT_PRE_FILTER: {} }));
beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('presents local poster, captions and offline credits with video', () => {
  const media = { id: 'starter:film/first-short', mediaType: 'video', mediaUrl: '/api/v1/starter-library/assets/video/digest', metadata: {
    assets: [
      { id: 'poster', role: 'poster', mime: 'image/png', url: '/api/v1/starter-library/assets/poster/' + 'a'.repeat(64) },
      { id: 'en', role: 'captions', mime: 'text/vtt', language: 'en', url: '/api/v1/starter-library/assets/en/' + 'b'.repeat(64) },
    ], credits: [{
      assetId: 'video', editionId: 'synthetic-video-v1', attribution: 'Synthetic attribution',
      source: 'Synthetic source', license: 'CC-BY-4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      previousChanges: ['Synthetic source edit'], changes: 'Synthetic caption adaptation',
    }],
  } };
  const { container, getByText } = render(<VideoPlayer media={media} advance={() => {}} clear={() => {}} />);
  expect(container.querySelector('video').getAttribute('poster')).toBe(media.metadata.assets[0].url);
  expect(container.querySelector('track').getAttribute('src')).toBe(media.metadata.assets[1].url);
  container.querySelector('summary').click();
  expect(getByText('Synthetic attribution')).toBeVisible();
  expect(getByText('CC-BY-4.0')).toBeVisible();
  expect(getByText('Edition synthetic-video-v1')).toBeVisible();
  expect(getByText('Synthetic source edit')).toBeVisible();
  expect(getByText('Synthetic caption adaptation')).toBeVisible();
});


it('does not attach external or unversioned starter asset URLs', () => {
  const media = { id: 'starter:film/first-short', mediaType: 'video', mediaUrl: '/local.mp4', metadata: {
    assets: [
      { id: 'bad-poster', role: 'poster', mime: 'image/png', url: 'https://example.invalid/poster.png' },
      { id: 'bad-caption', role: 'captions', mime: 'text/vtt', language: 'en', url: '/api/v1/starter-library/assets/bad-caption' },
    ],
  } };
  const { container } = render(<VideoPlayer media={media} advance={() => {}} clear={() => {}} />);
  expect(container.querySelector('video').hasAttribute('poster')).toBe(false);
  expect(container.querySelector('track')).toBeNull();
});

it('keeps credits off the picture while the film plays', () => {
  const media = { id: 'starter:film/first-short', mediaType: 'video', mediaUrl: '/local.mp4',
    metadata: { credits: [{ assetId: 'video', attribution: 'Synthetic attribution' }] } };
  const { container } = render(<VideoPlayer media={media} advance={() => {}} clear={() => {}} />);
  const video = container.querySelector('video');
  Object.defineProperty(video, 'paused', { configurable: true, value: false });
  fireEvent.play(video); fireEvent.playing(video); fireEvent.timeUpdate(video);
  expect(container.querySelector('.video-player-credits details')).toBeNull();
  Object.defineProperty(video, 'paused', { configurable: true, value: true });
  fireEvent.pause(video);
  expect(container.querySelector('.video-player-credits details')).not.toBeNull();
});
