// @vitest-environment node
import { readFileSync } from 'node:fs';
import { parse } from '@babel/parser';
import { expect, it } from 'vitest';

// A route gets an explicit shell decision before it joins BrowserAppViewport.
// Paths are relative to the repo root, as in the other frontend architecture checks.
const apps = {
  Connect: ['household/homeline', ['/connect', '/connect/call', '/connect/call/:dst', '/call']],
  Home: ['household/home', ['/home']],
  Health: ['wellness/health', ['/health', '/health/*']],
  Auto: ['household/auto', ['/auto', '/auto/*']],
  Life: ['personal/life', ['/life/*']],
  Instruct: ['learning/instruct', ['/instruct', '/school/teacher', '/school/teacher/*', '/school/teacher-next', '/school/teacher-next/*']],
  Study: ['learning/study', ['/study']],
  Notes: ['personal/notes', ['/notes', '/notes/:note']],
  Finance: ['money/finance', ['/budget', '/finances']],
  Showrunner: ['household/showrunner', ['/showrunner', '/showtime']], // Live cues take the whole screen.
};
const special = {
  '/admin/*': 'AppFrame with guarded drawer and breadcrumbs',
  '/feed/*': 'PlaybackFrame with persistent feed audio',
  '/library': 'PlaybackFrame with a persistent player',
  '/library/*': 'PlaybackFrame with a persistent player',
  '/settings/sessions': 'Account session utility',
  '/scan': 'Camera capture',
  '/share': 'Incoming share target',
  '/share/screen': 'Screen destination picker',
  '/chess/friends': 'AppChrome, compact list',
  '/chess/friends/:gameId': 'AppChrome, fluid so the board has the page',
  '/gathering/:id': 'AppChrome, fluid so what is open has the page',
  '/': 'Station directory and enrollment handoff',
  '/finance': 'Finance redirect',
};

function elements(path, factory) {
  const result = [];
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'JSXElement') result.push(node);
    for (const child of Object.values(node)) visit(child);
  }
  const program = parse(readFileSync(path, 'utf8'), { sourceType: 'module', plugins: ['jsx'] }).program;
  visit(factory ? program.body.find(node => node.declaration?.id?.name === factory) : program);
  return result;
}
const tag = node => node.openingElement?.name.name;
const attr = (node, key) => node.openingElement.attributes.find(a => a.name?.name === key)?.value;

it('accounts for every WebApp route, including dedicated surfaces', () => {
  const viewport = elements('frontend/src/main.jsx').find(node =>
    tag(node) === 'Route' && tag(attr(node, 'element')?.expression ?? {}) === 'BrowserAppViewport');
  const paths = viewport.children.filter(child => tag(child) === 'Route').map(node => attr(node, 'path')?.value);
  expect(viewport.children.some(child => child.expression?.callee?.name === 'registeredRoutes')).toBe(true);
  paths.push(...elements('frontend/src/composition/generated/Routes.jsx', 'registeredRoutes')
    .filter(node => tag(node) === 'Route').map(node => attr(node, 'path')?.value));
  expect(paths.sort()).toEqual([...Object.keys(special), ...Object.values(apps).flatMap(([, routes]) => routes)].sort());
});

it.each(Object.entries(apps))('%s opts into the shared grid on every AppChrome branch', (name, [path]) => {
  const frames = elements(`__app_modules/${path}/browser/${name}App.jsx`).filter(node => tag(node) === 'AppChrome');
  expect(frames.length).toBeGreaterThan(0);
  for (const frame of frames) expect(attr(frame, 'app')).toBeTruthy();
});

it.each([
  ['media/feed/browser/FeedApp.jsx', 'PlaybackFrame'],
  ['media/feed/browser/FeedApp.jsx', 'PlaybackHeader'],
  ['media/media-library/browser/shell/MediaAppShell.jsx', 'PlaybackFrame'],
  ['media/media-library/browser/shell/Dock.jsx', 'PlaybackHeader'],
])('%s uses %s', (path, component) => {
  expect(elements('__app_modules/' + path).some(node => tag(node) === component)).toBe(true);
});
