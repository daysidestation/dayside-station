// frontend/src/modules/Media/search/ScopeChips.test.jsx
// Tappable scope chips replacing the native scope <select> (spec D5). No
// props — everything is read from useSearchContext(), so the same test
// harness proves the contract SearchMode (Task 13) will rely on too.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const setScopeKey = vi.fn();
const { info } = vi.hoisted(() => ({ info: vi.fn() }));
let currentScopeKey = 'all';

// A parent WITHOUT its own `params` (Music) is grouping-only: tapping it
// reveals children but is not itself a selectable scope. Video/Books are
// plain leaves. This mirrors the shape documented in
// __docs/reference/media/search-scopes.md ("a parent may also carry its own
// params, making the whole category searchable in addition to its leaves").
// The third shape — a parent with BOTH children AND its own params, e.g. a
// real "Video" scope that's searchable on its own but also drills into
// Movies/Shows — is covered by its own test below with a dedicated fixture,
// so it doesn't have to share the constraints of the other three tests.
const baseScopes = [
  { key: 'all', label: 'All', params: '' },
  { key: 'video', label: 'Video', params: 'mediaType=video' },
  {
    key: 'music',
    label: 'Music',
    children: [
      { key: 'music-library', label: 'Library', params: 'source=plex&plex.libraryId=6' },
      { key: 'music-hymns', label: 'Hymns', params: 'source=plex&plex.libraryId=7' },
      { key: 'music-children', label: "Children's", params: 'source=plex&plex.libraryId=8' },
      { key: 'music-ambient', label: 'Ambient', params: 'source=plex&plex.libraryId=9' },
    ],
  },
  { key: 'books', label: 'Books', params: 'mediaType=book' },
];

let scopes = baseScopes;
let reading = {};

vi.mock("./useSearchContext.js", () => ({
  useSearchContext: () => ({
    scopes,
    currentScopeKey,
    currentScope: scopes.find((s) => s.key === currentScopeKey) ?? null,
    scopeError: null,
    ...reading,
    setScopeKey,
    resetScope: vi.fn(),
  }),
}));

vi.mock("../../../../../frontend/src/lib/logging/Logger.js", () => ({
  default: () => ({ child: () => ({ info }) }),
}));

import { ScopeChips } from "./ScopeChips.jsx";

beforeEach(() => {
  reading = {};
  scopes = baseScopes;
  currentScopeKey = 'all';
  setScopeKey.mockReset();
  info.mockReset();
});

describe('ScopeChips', () => {
  it('holds a row of chips until the filters are known', () => {
    scopes = [];
    reading = { scopesLoading: true };
    const view = render(<ScopeChips />);
    expect(screen.getByTestId('scope-chips').querySelectorAll('.ds-slot--loading .media-scope-chip')).toHaveLength(6);
    expect(screen.queryByRole('button')).toBeNull();
    // Known ones stay while they are read again.
    scopes = baseScopes;
    view.rerender(<ScopeChips />);
    expect(screen.getByTestId('scope-chip-all')).toBeInTheDocument();
    expect(screen.getByTestId('scope-chips').querySelector('.ds-slot--loading')).toBeNull();
  });

  it('filters that could not be read say so, and Retry asks again', () => {
    const retryScopes = vi.fn();
    scopes = [];
    reading = { scopeError: new Error('down'), retryScopes };
    render(<ScopeChips />);
    expect(screen.getByTestId('scope-chips').querySelector('.ds-slot--loading')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }));
    expect(retryScopes).toHaveBeenCalledTimes(1);
  });

  it('renders top-level scopes as chips with All selected', () => {
    render(<ScopeChips />);

    expect(screen.getByTestId('scope-chip-all')).toHaveTextContent('All');
    expect(screen.getByTestId('scope-chip-video')).toHaveTextContent('Video');
    expect(screen.getByTestId('scope-chip-music')).toHaveTextContent('Music');
    expect(screen.getByTestId('scope-chip-books')).toHaveTextContent('Books');

    expect(screen.getByTestId('scope-chip-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('scope-chip-video')).toHaveAttribute('aria-pressed', 'false');
    // Music only groups (children, no params of its own): a disclosure, not a toggle.
    expect(screen.getByTestId('scope-chip-music')).not.toHaveAttribute('aria-pressed');
    expect(screen.getByTestId('scope-chip-music')).toHaveAttribute('aria-expanded', 'false');
    // An arrow tells a group from a filter; the filters have none.
    expect(document.querySelectorAll('.media-scope-chip-caret')).toHaveLength(document.querySelectorAll('.media-scope-chip[aria-expanded]').length);
    expect(screen.getByTestId('scope-chip-books')).toHaveAttribute('aria-pressed', 'false');
  });

  it('tapping a parent with children reveals the child chip row', () => {
    render(<ScopeChips />);

    expect(screen.queryByTestId('scope-chip-music-library')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('scope-chip-music'));

    expect(screen.getByTestId('scope-chip-music-library')).toBeInTheDocument();
    expect(screen.getByTestId('scope-chip-music-hymns')).toBeInTheDocument();
    expect(screen.getByTestId('scope-chip-music-children')).toBeInTheDocument();
    expect(screen.getByTestId('scope-chip-music-ambient')).toBeInTheDocument();

    // Music carries no params of its own — revealing its children is not a
    // selection, so it must not narrow the search by itself.
    expect(setScopeKey).not.toHaveBeenCalled();
  });

  it('a press never takes the focus from the box, which would close the search', () => {
    render(<ScopeChips />);
    fireEvent.click(screen.getByTestId('scope-chip-music'));
    for (const key of ['music', 'music-hymns']) {
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      screen.getByTestId(`scope-chip-${key}`).dispatchEvent(down);
      expect(down.defaultPrevented).toBe(true);
    }
  });

  it('tapping a chip calls setScopeKey with its key and logs the selection', () => {
    render(<ScopeChips />);

    fireEvent.click(screen.getByTestId('scope-chip-video'));

    expect(setScopeKey).toHaveBeenCalledWith('video');
    expect(info).toHaveBeenCalledWith('search.scope_selected', { scopeKey: 'video', viaFallback: false });

    fireEvent.click(screen.getByTestId('scope-chip-music'));
    fireEvent.click(screen.getByTestId('scope-chip-music-hymns'));

    expect(setScopeKey).toHaveBeenCalledWith('music-hymns');
    expect(info).toHaveBeenCalledWith('search.scope_selected', { scopeKey: 'music-hymns', viaFallback: false });
  });

  it('auto-expands the owning parent row when mounted with a child scope already selected', () => {
    currentScopeKey = 'music-hymns';
    render(<ScopeChips />);

    expect(screen.getByTestId('scope-chip-music-hymns')).toBeInTheDocument();
    expect(screen.getByTestId('scope-chip-music-hymns')).toHaveAttribute('aria-pressed', 'true');
  });

  it('a group stays open while it holds the chosen filter', () => {
    currentScopeKey = 'music-hymns';
    render(<ScopeChips />);
    fireEvent.click(screen.getByTestId('scope-chip-music'));
    expect(screen.getByTestId('scope-chip-music-hymns')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('scope-chip-music')).toHaveAttribute('aria-expanded', 'true');
  });

  it('a filter chosen elsewhere, by a recent search, opens its group', () => {
    const view = render(<ScopeChips />);
    expect(screen.queryByTestId('scope-chip-music-hymns')).toBeNull();
    currentScopeKey = 'music-hymns';
    view.rerender(<ScopeChips />);
    expect(screen.getByTestId('scope-chip-music-hymns')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('scope-chip-music')).toHaveAttribute('aria-expanded', 'true');
  });

  it('another group can be opened beside the one that holds the chosen filter', () => {
    scopes = [...baseScopes, { key: 'reading', label: 'Reading', children: [{ key: 'comics', label: 'Comics', params: 'kind=comics' }] }];
    currentScopeKey = 'music-hymns';
    render(<ScopeChips />);
    fireEvent.click(screen.getByTestId('scope-chip-reading'));
    expect(screen.getByTestId('scope-chip-comics')).toBeInTheDocument();
    expect(screen.getByTestId('scope-chip-music-hymns')).toBeInTheDocument();
  });

  it("a group's row starts with the group's name, which also names it", () => {
    render(<ScopeChips />);
    fireEvent.click(screen.getByTestId('scope-chip-music'));
    const row = screen.getByRole('group', { name: 'Music:' });
    expect(row).toContainElement(screen.getByTestId('scope-chip-music-hymns'));
    expect(row.firstElementChild).toHaveTextContent(/^Music:$/);
  });

  it('tapping a parent that also carries its own params selects it AND reveals its children', () => {
    // The real-config case (search-scopes.md): a parent that is itself a
    // searchable scope ("All Video") in addition to grouping leaves under
    // it. Distinct from the Music fixture above, which has no params and
    // must NOT select on tap.
    scopes = [
      { key: 'all', label: 'All', params: '' },
      {
        key: 'video',
        label: 'Video',
        params: 'mediaType=video',
        children: [
          { key: 'video-movies', label: 'Movies', params: 'mediaType=video&form=movie' },
          { key: 'video-shows', label: 'Shows', params: 'mediaType=video&form=show' },
        ],
      },
      { key: 'books', label: 'Books', params: 'mediaType=book' },
    ];

    render(<ScopeChips />);

    expect(screen.queryByTestId('scope-chip-video-movies')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('scope-chip-video'));

    // (a) selects the parent itself
    expect(setScopeKey).toHaveBeenCalledWith('video');
    // (b) logs the selection
    expect(info).toHaveBeenCalledWith('search.scope_selected', { scopeKey: 'video', viaFallback: false });
    // (c) reveals the child row
    expect(screen.getByTestId('scope-chip-video-movies')).toBeInTheDocument();
    expect(screen.getByTestId('scope-chip-video-shows')).toBeInTheDocument();
  });
});

// 2026-12-02: the phone's row scrolls sideways, so the chosen chip could
// sit out of sight. The chosen scope is brought into view.
describe('ScopeChips keeps the chosen scope in view', () => {
  it('scrolls the pressed chip into view when the scope changes', () => {
    const scrolled = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scrollIntoView(options) { scrolled.push([this.getAttribute('data-testid'), options]); };
    try {
      scopes = baseScopes;
      currentScopeKey = 'all';
      const view = render(<ScopeChips />);
      scrolled.length = 0;
      currentScopeKey = 'books';
      view.rerender(<ScopeChips />);
      expect(scrolled).toEqual([['scope-chip-books', { block: 'nearest', inline: 'nearest' }]]);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});
