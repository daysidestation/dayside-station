// Two same-titled songs are told apart by their album. A row's status line
// ("On <screen>", a start in flight) used to REPLACE the line that named it,
// so a song being cast lost its album: the owner could not tell which one
// they were casting. Real SearchMode, real row; only the status is injected.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import { resetApiResourceCache } from "../../../../../frontend/src/lib/hooks/useApiResource.js";

vi.mock("../cast/useDispatch.js", () => ({ useDispatch: () => ({ dispatches: new Map() }) }));
vi.mock("./useContentDispatch.js", () => ({
  useContentDispatch: () => ({ dispatch: vi.fn(), dispatchLeafVerb: vi.fn(), playContainerAsQueue: vi.fn(), addToScreen: vi.fn() }),
}));
vi.mock("../controller/useSessionController.js", () => ({
  useSessionController: () => ({ queue: { playNow: vi.fn(), playNext: vi.fn(), addUpNext: vi.fn(), add: vi.fn() } }),
}));
vi.mock("../shell/NavProvider.jsx", () => ({ useNav: () => ({ push: vi.fn() }) }));
let results = [];
vi.mock("../../../../../__capabilities/content-catalog/browser/picker-controller.mjs", () => ({
  useContentCombobox: () => ({
    state: { search: 'same title', results }, handleInput: vi.fn(), select: vi.fn(),
    isSearching: false, pendingSources: [], sourceErrors: [], fellBackToAll: false,
  }),
}));
// The status a row carries: set per test (id -> text).
let statuses = {};
vi.mock("./useRowLabels.js", () => ({
  useRowLabels: () => ({
    rowLabelsFor: (item) => ({ play: 'Speaker', playTitle: `Play ${item.title}`, playIconOnly: true, subtitle: statuses[item.id] }),
    continueFor: () => null,
    screenFor: () => null,
  }),
}));
vi.mock("../logging/mediaLog.js", () => {
  const stub = new Proxy({}, { get: (t, k) => (t[k] ??= vi.fn()) });
  return { default: stub, mediaLog: stub };
});
vi.mock("../fleet/useFleetContext.js", () => ({ useFleetContext: () => ({ devices: [] }) }));
vi.mock("@/lib/ui/dismiss/useDismissLayer.js", () => ({ useDismissLayer: () => {} }));
vi.mock("../cast/DispatchTargetPicker.jsx", () => ({ DispatchTargetPicker: () => null }));
vi.mock("../../../../../frontend/src/lib/logging/Logger.js", () => {
  const getLogger = () => ({ child: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn() }) });
  return { default: getLogger, getLogger };
});
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: vi.fn() }));

import { SearchProvider } from "./SearchProvider.jsx";
import { CastTargetProvider } from "../cast/CastTargetProvider.jsx";
import { SearchMode } from "./SearchMode.jsx";

// The shape PlexAdapter._hubResultToTrackItem sends for a music track.
const song = (id, album) => ({
  id, source: 'plex', localId: id.slice(5), title: 'Same Title', mediaType: 'audio',
  metadata: {
    type: 'track', librarySectionTitle: 'Music', album, parentTitle: album,
    artist: 'Test Artist', albumArtist: 'Test Artist', grandparentTitle: 'Test Artist',
  },
});

async function mount() {
  DaysideAPI.mockImplementation(async (path) => (path === 'api/v1/media/config' ? { searchScopes: [] } : { items: [] }));
  await act(async () => {
    render(<MantineProvider><CastTargetProvider><SearchProvider><SearchMode onClose={() => {}} /></SearchProvider></CastTargetProvider></MantineProvider>);
  });
}
const subtitleOf = (id) => screen.getByTestId(`search-mode-result-${id}`).querySelector('.media-result-subtitle');

beforeEach(() => {
  vi.clearAllMocks();
  resetApiResourceCache();
  statuses = {};
  localStorage.clear();
});

describe('SearchMode rows for same-titled songs', () => {
  beforeEach(() => { results = [song('plex:1', 'Test Album A'), song('plex:2', 'Test Album B')]; });

  it('names each song by its album', async () => {
    await mount();
    expect(subtitleOf('plex:1').textContent).toBe('Song \u00b7 Test Artist \u2014 Test Album A');
    expect(subtitleOf('plex:2').textContent).toBe('Song \u00b7 Test Artist \u2014 Test Album B');
  });

  it('keeps the album visible while a status line is showing', async () => {
    statuses = { 'plex:1': 'On Test Speaker', 'plex:2': 'Starting on Test Speaker' };
    await mount();
    expect(subtitleOf('plex:1').textContent).toBe('Test Artist \u2014 Test Album A \u00b7 On Test Speaker');
    expect(subtitleOf('plex:2').textContent).toBe('Test Artist \u2014 Test Album B \u00b7 Starting on Test Speaker');
  });
});

describe('SearchMode rows with nothing to name', () => {
  it('a song with no parent renders no empty line and no dangling separator', async () => {
    results = [{ id: 'plex:3', source: 'plex', title: 'Same Title', mediaType: 'audio', metadata: { type: 'track' } }];
    await mount();
    expect(subtitleOf('plex:3').textContent).toBe('Song');
  });

  it('a status on a song with no parent is the status alone', async () => {
    results = [{ id: 'plex:3', source: 'plex', title: 'Same Title', mediaType: 'audio', metadata: { type: 'track' } }];
    statuses = { 'plex:3': 'On Test Speaker' };
    await mount();
    expect(subtitleOf('plex:3').textContent).toBe('On Test Speaker');
  });

  it('a film with a status keeps the status alone, as before', async () => {
    results = [{ id: 'plex:4', title: 'A Film', type: 'movie', itemType: 'leaf' }];
    statuses = { 'plex:4': 'On Test Speaker' };
    await mount();
    expect(subtitleOf('plex:4').textContent).toBe('On Test Speaker');
  });
});
