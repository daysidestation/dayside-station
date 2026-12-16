// Dev-only preview: the agenda planner and a plain list, both through the
// Lists table, inside the admin shell. Everything is invented and in memory:
// the agenda API is the journey tests' fake server, and the content catalog
// is answered here. Opened through /_agenda-planner-preview.html, which the
// production build never includes.
//
//   ?view=planner  the planner for an invented weekly series (default)
//   ?view=list     a plain list in the same table
//   &refuse=1      the server refuses every change (to see the refusal header)
//   &dates=1       the household reads its open dates from the series files, so a
//                  date's own changes are offered; tonight has something on it
//                  only, a hidden item and its own start time, and the next
//                  meeting is held on another day
//   &bonus=1      a bonus meeting can be added (Phase 9), with three added: a
//                  titled copy of the next meeting midweek, a second meeting on
//                  the next meeting date with something of its own, and a
//                  cancelled one
//
// Portraits come from a preview-only service worker; see servePortraits.
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Notifications } from '@mantine/notifications';
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import '../../../../../../frontend/src/Apps/AdminApp.scss';
import { AppThemeProvider } from '../../../../../../frontend/src/lib/ui/AppThemeProvider.jsx';
import { ADMIN_PACK } from '../../../../../../frontend/src/modules/Admin/adminTheme.js';
import AdminLayout from '../../../../../../frontend/src/modules/Admin/AdminLayout.jsx';
import AgendaTable from '../AgendaTable.jsx';
import { createFakeServer, fakeItemId } from '../journeys/fakeServer.js';
import { WEEKDAYS } from '../../../portable/occurrences.mjs';
import { AGENDA_PAGE_ROUTES, agendaPages } from '../../../portable/agendaRoutes.mjs';
import { ListDraftEditor } from '../../../../../../__capabilities/content-catalog/browser/list-editor.jsx';
import { createParameterEditorRegistry } from '../../../../../../frontend/src/composition/participants/ParameterEditor.js';

/* ---------- invented content ---------- */

const SONGS = {
  'library:5101': 'Hearth and Home',
  'library:5102': 'Little Lanterns',
  'library:5103': 'Paper Boats',
  'library:5104': 'The Long Road',
  'library:5105': 'Morning on the Hill',
};

const EPISODES = {
  'library:7001': 'Winter Tales 1: The Fox and the Lantern',
  'library:7002': 'Winter Tales 2: The Frozen Mill',
  'library:7003': 'Winter Tales 3: A Coat for the Moon',
  'library:7004': 'Winter Tales 4: The Snow Bell',
  'library:7005': 'Winter Tales 5: Home by Starlight',
  'library:7006': 'Winter Tales 6: The Last Sleigh',
};

const TREATS = {
  'library:8101': 'Cocoa and Cookies',
  'library:8102': 'Popcorn Bar',
};

const FILMS = {
  'library:9101': 'The Kite Makers',
  'library:9102': 'Harbor Lights',
  'library:9103': 'A Year of Small Things',
  'library:9104': 'The Paper Garden',
  'library:9105': 'North Wind',
};

const TITLES = { ...SONGS, ...EPISODES, ...TREATS, ...FILMS, 'library:7000': 'Winter Tales' };

const PEOPLE = [
  { id: 'mara', name: 'Mara' },
  { id: 'theo', name: 'Theo' },
  { id: 'june', name: 'June' },
  { id: 'owen', name: 'Owen' },
];

/** Named guests in the household directory, invented. */
const GUESTS = [
  { id: 'grandma-rose', name: 'Grandma Rose' },
  { id: 'uncle-ben', name: 'Uncle Ben' },
];

/** Titles with no artwork, as real catalog items sometimes are: they show the source glyph. */
const WITHOUT_ARTWORK = new Set(['library:5104']);

/**
 * Placeholder cover art for an invented title: a small landscape (sky, sun,
 * two hills) whose colours follow the title. Pictures only, never letters.
 */
function artwork(title) {
  let hash = 0;
  for (const letter of title) {
    hash = (hash * 31 + letter.charCodeAt(0)) % 360;
  }
  const sky = `hsl(${hash},55%,62%)`;
  const dusk = `hsl(${(hash + 40) % 360},60%,38%)`;
  const near = `hsl(${(hash + 160) % 360},35%,26%)`;
  const far = `hsl(${(hash + 140) % 360},30%,40%)`;
  const sunX = 14 + (hash % 36);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
    + '<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1">'
    + `<stop offset="0" stop-color="${sky}"/><stop offset="1" stop-color="${dusk}"/></linearGradient></defs>`
    + '<rect width="64" height="64" fill="url(#s)"/>'
    + `<circle cx="${sunX}" cy="22" r="8" fill="hsl(45,90%,80%)" opacity="0.9"/>`
    + `<path d="M0 46 Q18 30 34 42 T64 38 V64 H0Z" fill="${far}"/>`
    + `<path d="M0 54 Q22 42 40 52 T64 50 V64 H0Z" fill="${near}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function artworkOf(id) {
  return WITHOUT_ARTWORK.has(id) ? undefined : artwork(TITLES[id]);
}

/** Where an invented title sits in the library, as the catalog reports it. */
function metadataOf(id) {
  if (SONGS[id]) return { type: 'track', parentTitle: 'Songs for Evenings', grandparentTitle: 'The Fireside Choir' };
  if (EPISODES[id]) {
    const itemIndex = Object.keys(EPISODES).indexOf(id) + 1;
    return { type: 'episode', parentTitle: 'Season 1', grandparentTitle: 'Winter Tales', itemIndex };
  }
  if (id === 'library:7000') return { type: 'show', librarySectionTitle: 'Family Shows', childCount: 6 };
  if (TREATS[id]) return { type: 'movie', librarySectionTitle: 'Kitchen Videos' };
  return { type: 'movie', librarySectionTitle: 'Family Films' };
}

function contentItem(id) {
  const metadata = metadataOf(id);
  return {
    id,
    title: TITLES[id],
    source: 'library',
    type: metadata.type,
    thumbnail: artworkOf(id),
    parent: metadata.parentTitle,
    grandparent: metadata.grandparentTitle,
    library: metadata.librarySectionTitle,
  };
}

/* ---------- the content catalog, answered in the page ---------- */

function answer(url) {
  const info = url.pathname.match(/^\/api\/v1\/info\/([^/]+)\/(.*)$/);
  if (info) {
    const id = `${decodeURIComponent(info[1])}:${decodeURIComponent(info[2])}`;
    if (!TITLES[id]) return { title: id };
    return { title: TITLES[id], thumbnail: artworkOf(id), metadata: metadataOf(id) };
  }
  if (url.pathname === '/api/v1/content/query/search') {
    const text = (url.searchParams.get('text') || '').toLowerCase();
    const items = Object.keys(TITLES)
      .filter((id) => text && TITLES[id].toLowerCase().includes(text))
      .map(contentItem);
    return { items };
  }
  if (url.pathname === '/api/v1/gratitude/bootstrap') {
    return { users: PEOPLE };
  }
  return {};
}

function stubCatalog() {
  window.EventSource = undefined;
  const realFetch = window.fetch.bind(window);
  window.fetch = async (request, init) => {
    const url = new URL(String(request?.url || request), window.location.origin);
    if (!url.pathname.startsWith('/api/')) {
      return realFetch(request, init);
    }
    return new Response(JSON.stringify(answer(url)), { headers: { 'Content-Type': 'application/json' } });
  };
}

/* ---------- an invented weekly series ---------- */

const SPAN = { from: '2026-11-01', until: null };

function row(title, item, rule, extra = {}) {
  return { title, item, rule, span: SPAN, ...extra };
}

function familyNight() {
  const series = {
    series_id: 'family-night',
    title: 'Family Night',
    status: 'active',
    calendar: { frequency: 'weekly', timezone: 'America/Los_Angeles', meeting_day: WEEKDAYS[0], rollover: '03:00' },
  };
  const program = {
    schema: 'agenda-program/v2',
    household_id: 'household-1',
    series_id: 'family-night',
    revision: 12,
    people: PEOPLE.map((person, index) => ({ id: `p${index + 1}`, person: { kind: 'user', id: person.id } })),
    sections: [{ uid: 'main', rows: ['opening', 'featured', 'story', 'review', 'game', 'treat'] }],
    rows: {
      opening: row('Opening song', { action: 'Play' }, { kind: 'pick', when_empty: 'hold' }, {
        cells: {
          '2026-12-13': { input: 'library:5102' },
          '2026-12-20': { input: 'library:5103' },
          '2027-01-03': { input: 'library:5104' },
        },
      }),
      featured: row(
        'Featured person',
        { action: 'Open' },
        { kind: 'rotate', over: 'people', value: 'app:person-card/{person.id}' },
      ),
      story: row('Story', { action: 'Play' }, { kind: 'next', within: 'library:7000' }, {
        cells: { '2026-12-27': { input: 'library:9105', once: true } },
      }),
      review: row('Weekly review', { input: 'app:weekly-review', action: 'Open' }, { kind: 'repeat' }),
      game: row('Game', { input: 'app:gratitude', action: 'Open' }, { kind: 'repeat' }),
      treat: row('Treat', { action: 'Play' }, { kind: 'pick', when_empty: 'off' }, {
        cells: { '2026-12-13': { input: 'library:8101' }, '2026-12-20': { input: 'library:8102' } },
      }),
    },
    occurrences: DATES ? { '2026-12-20': { held_on: '2026-12-22' } } : {},
  };
  const held = {
    '2026-12-06': {
      opening: { input: 'library:5101', action: 'Play' },
      featured: { input: 'app:person-card/owen', action: 'Open' },
      story: { input: 'library:7001', action: 'Play' },
      review: { input: 'app:weekly-review', action: 'Open' },
      game: { input: 'app:gratitude', action: 'Open' },
    },
  };
  const sequences = { story: Object.keys(EPISODES) };
  const household = PEOPLE.map((person) => ({
    person: { kind: 'user', id: person.id },
    display: { name: person.name, avatar: { kind: 'user-avatar', userId: person.id } },
  }));
  const guests = GUESTS.map((guest) => ({ person: { kind: 'guest', id: guest.id }, display: { name: guest.name } }));
  const people = [...household, ...guests];
  // The meeting day's evening, 7 pm in the series' timezone: the meeting is tonight.
  const now = () => new Date('2026-12-14T03:00:00Z');
  const sources = { 'library:7000': 'Winter Tales' };
  const server = createFakeServer({
    series, program, held, sequences, now, people, sources, dateChanges: DATES, bonusMeetings: BONUS,
  });
  server.describe = async (target) => {
    if (target.value !== 'gratitude') {
      return { document: null };
    }
    return { document: { consumer: GAME_CONSUMER, editorKey: 'games', selectorSupport: ['all', 'explicit'] } };
  };
  if (REFUSE) {
    server.commands = async () => {
      throw Object.assign(new Error('Refused in the preview'), { status: 409, code: 'revision_conflict' });
    };
  }
  return server;
}

const PAGE_PARAMS = new URLSearchParams(window.location.search);
const REFUSE = PAGE_PARAMS.has('refuse');
const DATES = PAGE_PARAMS.has('dates');
const BONUS = PAGE_PARAMS.has('bonus');

/** Tonight's own changes, made through the fake server as the planner would make them. */
async function seedDateChanges(server) {
  const tonight = 'family-night/2026-12-13';
  await server.dateCommands('family-night', {
    op_id: 'seed-1',
    commands: [
      { aggregate: tonight, type: 'addItem', item: { title: 'Visitor talk', target: 'library:9102', action: 'Play' } },
      { aggregate: tonight, type: 'hide', itemId: fakeItemId('review'), hidden: true },
      { aggregate: tonight, type: 'setDisplayStart', value: '18:30' },
    ],
  });
}

/** Three bonus meetings, added and changed through the fake server as the planner would. */
async function seedBonusMeetings(server) {
  const add = (opId, date, basis) => server.addMeeting('family-night', { op_id: opId, date, basis });
  const midweek = (await add('seed-b1', '2026-12-16', 'template')).document.results[0].occurrenceId;
  const second = (await add('seed-b2', '2026-12-20', 'empty')).document.results[0].occurrenceId;
  const cancelled = (await add('seed-b3', '2026-12-23', 'template')).document.results[0].occurrenceId;
  await server.dateCommands('family-night', {
    op_id: 'seed-b4',
    commands: [
      { aggregate: midweek, type: 'setTitle', value: 'Holiday games' },
      { aggregate: second, type: 'addItem', item: { title: 'Film', target: 'library:9101', action: 'Play' } },
      { aggregate: cancelled, type: 'skip' },
    ],
  });
}

/* ---------- an activity editor, so the game row shows Players ---------- */

const GAME_CONSUMER = { id: 'games', version: 1 };

function GamePanel({ participants }) {
  return <div>Playing: {participants.map((person) => person.display.name).join(', ')}</div>;
}

const EDITORS = createParameterEditorRegistry([{
  itemType: GAME_CONSUMER,
  Panel: GamePanel,
  defaultSettings: () => ({}),
  remapParticipantKeys: ({ settings }) => settings,
  parametersOf: () => ({ item: {}, perParticipant: {} }),
}]);

/* ---------- a plain list in the same table ---------- */

const MOVIE_NIGHT = {
  sections: [{
    uid: 'films',
    title: 'Movie night',
    items: Object.keys(FILMS).map((id, index) => ({
      uid: `film-${index + 1}`,
      title: FILMS[id],
      play: { contentId: id },
      active: index !== 3,
    })),
  }],
};

function PlainList() {
  const [list] = useState(MOVIE_NIGHT);
  return <ListDraftEditor list={list} onEdit={() => {}} />;
}

/* ---------- the page ---------- */

function Preview({ view, server }) {
  const entry = view === 'list' ? '/admin/content/lists/movie-night' : agendaPages.series('family-night');
  return (
    <AppThemeProvider pack={ADMIN_PACK} className="admin-theme" scopeId="admin-theme" forceColorScheme="dark">
      <div id="admin-portals" />
      <Notifications position="bottom-right" autoClose={3000} />
      <MemoryRouter initialEntries={[entry]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route
              path={AGENDA_PAGE_ROUTES.series}
              element={<AgendaTable client={server} storage={window.sessionStorage} editors={EDITORS} />}
            />
            <Route path="content/lists/:name" element={<PlainList />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AppThemeProvider>
  );
}

// The worker controls this page only (its scope is the page itself), and the
// page waits for it at most this long, so it never stays blank.
const PORTRAIT_WAIT_MS = 2000;

/**
 * The household's portraits come from a preview-only service worker
 * (/_agenda-planner-preview-portraits.js), so the page loads them as the app
 * does. The page renders once the worker controls it, or after two seconds
 * without portraits.
 */
async function servePortraits() {
  if (!('serviceWorker' in navigator)) {
    return;
  }
  try {
    await navigator.serviceWorker.register('/_agenda-planner-preview-portraits.js', {
      scope: '/_agenda-planner-preview.html',
    });
  } catch {
    return;
  }
  if (navigator.serviceWorker.controller) {
    return;
  }
  await new Promise((resolve) => {
    navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
    setTimeout(resolve, PORTRAIT_WAIT_MS);
  });
}

stubCatalog();
await servePortraits();
const view = PAGE_PARAMS.get('view') || 'planner';
const server = familyNight();
if (DATES) {
  await seedDateChanges(server);
}
if (BONUS) {
  await seedBonusMeetings(server);
}
createRoot(document.getElementById('root')).render(<Preview view={view} server={server} />);
