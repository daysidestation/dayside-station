import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { CourseGridRoute } from './Videos.jsx';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../../../../../frontend/src/lib/logging/Logger.js', () => ({
  default: () => ({ child: () => ({ info() {}, debug() {}, warn() {}, error() {} }) }),
}));
vi.mock('../../../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: api }));
vi.mock('../../PianoConfig.jsx', () => ({ usePianoKioskConfig: () => ({ basePath: '/piano', config: { videos: {} } }) }));
vi.mock('../../PianoUserContext.jsx', () => ({ usePianoUser: () => ({ currentUser: 'guest' }) }));
let receive;
vi.mock('../../PianoMidiContext.jsx', () => ({
  usePianoMidi: () => ({ subscribe(fn) { receive = fn; return () => { receive = undefined; }; } }),
}));
afterEach(() => { cleanup(); api.mockReset(); });

const exerciseNotes = [[60], [62], [64], [65], [67], [69], [71], [72], [61], [70]];
const units = exerciseNotes.map((notes, i) => ({
  id: 'fixture-' + (i + 1), part: 'Synthetic practice', title: 'Fixture exercise ' + (i + 1),
  body: 'Synthetic instructions', task: 'Play the displayed key.', notes,
}));
const payloads = {
  lesson: { schemaVersion: 1, title: 'Synthetic introduction' },
  source: { schemaVersion: 1, title: 'Synthetic source', creator: 'Synthetic author',
    source: 'https://example.invalid/reviewed/source', sourceLicense: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', changes: 'Synthetic adaptation' },
  exercises: { schemaVersion: 1, units },
  score: { schemaVersion: 1, scores: {} },
  illustration: { schemaVersion: 1, trebleClefPath: 'M 30 60 L 30 12' },
  audio: { schemaVersion: 1, partials: [[1, 0.1, 0.5]] },
};
const assetNames = {
  lesson: ['piano-intro-adapted-lesson-v1', 'piano-intro-local-adapted-lesson-1'],
  source: ['piano-intro-lesson-v1', 'oercommons-lesson-120741'],
  exercises: ['piano-intro-exercises-v1', 'piano-intro-local-exercises-1'],
  score: ['piano-intro-score-v1', 'piano-intro-local-score-1'],
  illustration: ['piano-intro-illustrations-v1', 'piano-intro-local-illustrations-1'],
  audio: ['piano-intro-synthesized-audio-v1', 'piano-intro-local-synthesized-audio-1'],
};
const assets = Object.entries(assetNames).map(([role, [id, editionId]], index) => {
  const sha256 = String(index + 1).repeat(64);
  return {
    role, id, editionId, mime: 'application/json', sha256, url: '/api/v1/starter-library/assets/' + id + '/' + sha256,
    children: role === 'lesson' ? Object.values(assetNames).slice(1).map(([child]) => child) : [],
  };
});
const item = {
  id: 'starter:intro-to-piano', itemId: 'intro-to-piano', packId: 'piano-intro', version: '1',
  reader: 'piano', readerVersion: '1', kind: 'course', metadata: { title: 'Synthetic introduction' },
  assets,
  credits: assets.map(asset => ({
    assetId: asset.id, editionId: asset.editionId, sha256: asset.sha256,
    attribution: 'Synthetic author (' + asset.role + ')',
    source: 'Synthetic reviewed ' + asset.role + ' edition',
    sourceUri: 'https://example.invalid/reviewed/' + asset.role,
    license: 'CC-BY-4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    changes: 'Synthetic changes to ' + asset.role,
    attributionParties: ['Synthetic ' + asset.role + ' contributor'],
    notices: ['Synthetic ' + asset.role + ' notice'],
    previousChanges: ['Synthetic ' + asset.role + ' history'],
  })),
};

function open() {
  return render(<MemoryRouter initialEntries={['/piano/videos/intro-to-piano']}>
    <Routes>
      <Route path="/piano/videos/intro-to-piano" element={<CourseGridRoute groups={[]} starter openIntro />} />
    </Routes>
  </MemoryRouter>);
}

it('plays all ten installed exercises with touch and MIDI, with reviewed credits and no progress writes', async () => {
  api.mockImplementation(async path => {
    if (path.includes('/items/')) return item;
    const asset = item.assets.find(asset => asset.url.replace(/^\//, '') === path.replace(/^\//, ''));
    if (!asset) throw Object.assign(new Error('Unexpected fixture request'), { status: 404 });
    return payloads[asset.role];
  });
  const { container } = open();
  expect(await screen.findByRole('heading', { name: 'Fixture exercise 1' })).toBeTruthy();
  expect(screen.getByText('Synthetic author (source)')).toBeTruthy();
  const tap = note => fireEvent.click(container.querySelector('button[data-pitch="' + note + '"]'));
  tap(62);
  expect(screen.getByRole('status').textContent).toMatch(/try/i);
  expect(screen.getByRole('button', { name: 'Next' }).disabled).toBe(true);
  for (const [i, notes] of exerciseNotes.entries()) {
    expect(screen.getByRole('heading', { name: 'Fixture exercise ' + (i + 1) })).toBeTruthy();
    for (const note of notes) {
      if (i % 2 === 0) tap(note);
      else act(() => receive({ type: 'note_on', note, velocity: 70 }));
    }
    fireEvent.click(screen.getByRole('button', { name: i === 9 ? 'Finish' : 'Next' }));
  }
  expect(screen.getByText(/leaves assigned lessons and grades unchanged/)).toBeTruthy();
  expect(api.mock.calls.every(([path, , method]) => path.includes('starter-library') && (!method || method === 'GET'))).toBe(true);
});

it('rechecks a previously opened lesson and closes it when the installed gate changes', async () => {
  let installed = true;
  api.mockImplementation(async path => {
    if (path.includes('/items/') && installed) return item;
    const asset = item.assets.find(asset => asset.url.replace(/^\//, '') === path.replace(/^\//, ''));
    if (asset && installed) return payloads[asset.role];
    throw Object.assign(new Error('Unavailable'), { status: 404 });
  });
  open();
  expect(await screen.findByRole('heading', { name: 'Fixture exercise 1' })).toBeTruthy();
  installed = false;
  fireEvent.focus(window);
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Fixture exercise 1' })).toBeNull());
  expect(await screen.findByText(/course is off/i)).toBeTruthy();
  expect(receive).toBeUndefined();
});

it('renders reviewed attribution parties, notices, prior changes and the source URI', async () => {
  api.mockImplementation(async path => {
    if (path.includes('/items/')) return item;
    const asset = item.assets.find(asset => asset.url.slice(1) === path);
    return payloads[asset?.role];
  });
  open();
  expect(await screen.findByRole('link', { name: 'Synthetic reviewed source edition' }))
    .toHaveAttribute('href', 'https://example.invalid/reviewed/source');
  expect(screen.getByText('Synthetic source contributor')).toBeTruthy();
  expect(screen.getByText('Synthetic source notice')).toBeTruthy();
  expect(screen.getByText('Synthetic source history')).toBeTruthy();
});

it('never presents a lesson whose edition is withdrawn while the final document is in flight', async () => {
  const opening = Promise.withResolvers();
  const finalDocument = Promise.withResolvers();
  let available = true;
  api.mockImplementation(async path => {
    if (path.includes('/items/')) {
      if (available) return item;
      throw Object.assign(new Error('Withdrawn'), { status: 404 });
    }
    const asset = item.assets.find(asset => asset.url.slice(1) === path);
    if (asset?.role === 'illustration') {
      opening.resolve();
      return finalDocument.promise;
    }
    return payloads[asset?.role];
  });
  open();
  await opening.promise;
  available = false;
  finalDocument.resolve(payloads.illustration);
  expect(await screen.findByText(/course is off/i, {}, { timeout: 1500 })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Fixture exercise 1' })).toBeNull();
});

it('requires every digest-matching credit before playing a cached installed edition', async () => {
  api.mockImplementation(async path => {
    if (path.includes('/items/')) return { ...item, credits: item.credits.filter(credit => credit.assetId !== assetNames.source[0]) };
    const asset = item.assets.find(asset => asset.url.slice(1) === path);
    return payloads[asset?.role];
  });
  open();
  expect(await screen.findByText(/course is off/i, {}, { timeout: 1500 })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Fixture exercise 1' })).toBeNull();
});
