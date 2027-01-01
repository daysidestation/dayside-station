import { afterEach, beforeAll, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, useLocation, useNavigate } from 'react-router-dom';
import { RouteLeaveGuard } from '@/lib/RouteLeaveGuard.jsx';
import { MantineProvider } from '@mantine/core';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { registeredRoutes } from '@/composition/generated/Routes.jsx';
import InstalledInstruct, { Assignments } from '@/composition/instruct.jsx';
import express from 'express';
import request from 'supertest';

import { AssignmentContext, AssignmentLauncher } from '@/lib/identity/AssignmentLauncher.jsx';
import { ParticipantAssignments } from './Live.jsx';
import { InstructApp } from './InstructApp.jsx';
import { createInstructRouter } from '#composition/instruct.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';

const scopedAuth = {
  catalog: createFoundationActionCatalog(),
  accessService: { authorize: async () => ({ effect: 'allow', policyRevision: 1 }) },
  routes: { isCurrent: () => true }, sessionStore: { resolve: () => true },
};

const path = '/api/v1/instruct/today';
const suffix = '?section=math&return=%2Fschool%3Fx%3D1&studyDay=2026-12-28#work';
// The School workspace loads on demand. Compile it before a test waits for it.
beforeAll(() => import('@/composition/school/teacher.jsx'), 120_000);
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem('ds_token');
});

function Destination() {
  const { pathname, search, hash } = useLocation();
  return <output>{pathname + search + hash}</output>;
}

function mount(apps, read, initial = '/instruct' + suffix, school, controls) {
  const fetch = vi.fn(async (url, options) => {
    if (url === '/api/v1/auth/me') return Response.json({
      householdId: 'home', accountId: 'adult', personId: 'person', sessionId: 'sid', apps,
    });
    if (url.startsWith('/api/v1/instruct/')) return read(url, options);
    if (school && url.startsWith('/api/v1/school/')) return school(url);
    throw new Error('Unexpected request');
  });
  vi.stubGlobal('fetch', fetch);
  // As in main.jsx: the leave guard sits between the router and the routes.
  render(<MemoryRouter initialEntries={[initial]}>
    <RouteLeaveGuard>
      <MantineProvider>
        <PublicAuthContext.Provider value={{ data: { sessionMode: 'scoped', householdId: 'home' } }}>
          <Routes>
            {registeredRoutes({ InstructApp: InstalledInstruct, StationEntry: Destination })}

          </Routes>
          {controls}
        </PublicAuthContext.Provider>
      </MantineProvider>
    </RouteLeaveGuard>
  </MemoryRouter>);
}

it('denies a delegated administrator at the mounted gate before fetching Today', async () => {
  const today = vi.fn();
  mount(['admin'], today);
  expect(await screen.findByText('Access denied')).toBeTruthy();
  expect(today).not.toHaveBeenCalled();
  expect(screen.queryByText('Today')).toBeNull();
});

it('rejects profile-only access', async () => {
  const app = express();
  const listLearners = vi.fn(() => [{ id: 'sample', name: 'Sam' }]);
  let identity;
  app.use((req, res, next) => {
    req.authIdentity = identity;
    req.householdId = 'home';
    req.user = { sub: 'teacher', roles: ['admin'] };
    next();
  });
  app.use('/api/v1/instruct', createInstructRouter({ scopedAuth, householdId: 'home', schoolReads: { courses: async learners => [{ courseId: 'art 1', title: 'Drawing', subject: 'Art',
    learners: learners.map(person => ({ ...person, completed: 3, total: 8 })), posterUrl: '/art.jpg' }] }, clock: () => Date.parse('2026-12-28T12:00Z'), schoolLearnerDirectory: { listLearners } }));
  const guest = request(app);
  const denied = await guest.get(path + '?teacherId=teacher');
  expect(denied.status).toBe(403);
  expect(denied.body).toEqual({ error: 'Access denied' });
  expect(listLearners).not.toHaveBeenCalled();

  identity = {
    actor: { kind: 'account', id: 'adult' }, householdId: 'home', session: { id: 'sid' },
    evidence: [{ kind: 'session', ref: 'sid', expiresAt: Date.parse('2026-12-29T12:00Z') }],
    membership: { householdId: 'home', accountId: 'adult', ageClass: 'adult', active: true, roles: ['admin'] },
  };
  localStorage.setItem('ds_token', 'conflicting-legacy-bearer');
  mount(['admin', 'instruct'], async url => {
    const response = await request(app).get(url);
    return Response.json(response.body, { status: response.status });
  });
  const enrolled = within(await screen.findByRole('list', { name: 'Drawing learners' }));
  expect(screen.getByRole('heading', { name: 'Courses' })).toBeTruthy();
  expect(screen.getByRole('img', { name: '3 of 8 lessons complete' })).toBeTruthy();
  expect(screen.getByRole('link', { name: /Drawing/ }).getAttribute('href')).toBe('/school/teacher/curriculum/art%201' + suffix);
  expect(enrolled.getByRole('link', { name: /Sam/ }).getAttribute('href')).toBe('/school/teacher/students/sample/courses/art%201' + suffix);
  // The queue digest is requested by a passive effect after the course list renders.
  await vi.waitFor(() => expect(fetch.mock.calls.filter(([url]) => url.startsWith('/api/v1/instruct/'))
    .map(([url]) => url)).toEqual(['/api/v1/instruct/courses', path]));

  expect(screen.getByRole('button', { name: 'Account' })).toBeTruthy();
  fireEvent.click(screen.getByRole('link', { name: 'People' }));
  expect(await screen.findByRole('heading', { name: 'School instructors' })).toBeTruthy();
  const calls = fetch.mock.calls.filter(([url]) => url.startsWith('/api/v1/instruct/'));
  expect(calls.some(([url]) => url.startsWith('/api/v1/instruct/people?'))).toBe(true);
  for (const [, init] of calls) {
    expect(init.credentials).toBe('same-origin');
    expect(new Headers(init.headers).has('authorization')).toBe(false);
  }
  const today = screen.getByRole('link', { name: 'Today' });
  expect(today.getAttribute('href')).toBe('/instruct' + suffix.replace('#work', '&view=today#work'));
  fireEvent.click(today);
  const queue = await screen.findByRole('link', { name: 'Review queue' });
  expect(queue.getAttribute('href')).toBe('/school/teacher/queue' + suffix);
});

it('shows neither learner data nor Teacher navigation when denied', async () => {
  render(<MemoryRouter><InstructApp api={{ courses: async () => null }} /></MemoryRouter>);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Available apps' }).getAttribute('href')).toBe('/');
  expect(screen.queryByText('Sam')).toBeNull();
  expect(screen.queryByText('Open Teacher')).toBeNull();
});

it('retries a failed read and links an empty roster to School setup', async () => {
  const today = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce({ studyDay: '2026-12-28', roster: [] });
  render(<MemoryRouter initialEntries={['/instruct?view=today']}><InstructApp api={{ today }} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect((await screen.findByRole('link', { name: 'Set up School' })).getAttribute('href')).toBe('/admin/household/setup');
});

it.each(['/school/teacher', '/school/teacher-next/students/sample/operations'])('protects %s before native reads', async path => {
  const check = vi.fn();
  mount(['admin'], check, path + suffix);
  await screen.findByText('Access denied');
  expect(check).not.toHaveBeenCalled();
});

it('never mounts native panels after API denial despite SPA admission', async () => {
  mount(['admin', 'instruct'], () => Response.json({}, { status: 403 }), '/school/teacher-next/curriculum/art');
  await screen.findByText('Household administrator access required.');
  expect(fetch).toHaveBeenCalledWith('/api/v1/instruct/courses', expect.objectContaining({ method: 'HEAD' }));
  expect(fetch.mock.calls.some(([url]) => url.startsWith('/api/v1/school/'))).toBe(false);
});

it('keeps the course available after an image failure and distinguishes no enrollment from an empty catalog', async () => {
  const view = courses => <MemoryRouter><InstructApp api={{ courses: async () => ({ courses }) }} /></MemoryRouter>;
  const result = render(view([{ courseId: 'math', title: 'Algebra', subject: 'Math', posterUrl: '/cover', learners: [] }]));
  await screen.findByText('No learners enrolled');
  fireEvent.error(result.container.querySelector('img[src="/cover"]'));
  expect(screen.getByRole('link', { name: /Algebra/ })).toBeTruthy();
  expect(result.container.querySelector('img[src="/cover"]')).toBeNull();
  result.rerender(view([]));
  await screen.findByText('No courses published yet');
});

it('loads curriculum bookmarks inside one authorized shell with Courses selected', async () => {
  const school = url => {
    if (url.endsWith('/roster')) return Response.json([{ id: 'sample', name: 'Sam' }]);
    if (url.endsWith('/teachers')) return Response.json({ configured: true, teachers: [{ id: 'jordan', name: 'Jordan' }] });
    if (url.endsWith('/curriculum/art')) return Response.json({
      course: { title: 'Drawing', subject: 'Art', posterUrl: '/cover.jpg' }, units: [{ unitId: 'u' }],
    });
    if (url.endsWith('/lifecycle/curriculum/units')) return Response.json({
      units: [{ courseId: 'art', unitId: 'u', title: 'Lines' }],
    });
    return Response.json({}, { status: 404 });
  };
  const query = '?courseLearner=sam&tag=a&tag=b&return=%2Fschool#work';
  mount(['admin', 'instruct'], (url, options) => {
    if (options.method === 'HEAD') return new Response(null, { status: 200 });
    return Response.json(url.endsWith('/courses') ? { courses: catalog } : { roster: [] });
  }, '/school/teacher-next/curriculum/art' + query, school);
  await screen.findByRole('navigation', { name: 'Workspace' }, { timeout: 5000 });
  expect(screen.getAllByRole('main')).toHaveLength(1);
  expect(screen.getByRole('link', { name: 'Courses' }).getAttribute('aria-current')).toBe('page');
  await screen.findByText('Lines');
  expect(screen.getByRole('button', { name: 'Choose instructor' })).toBeTruthy();
  fireEvent.click(screen.getByText('Lines'));
  fireEvent.click(screen.getByRole('link', { name: 'Open lesson' }));
  await screen.findByRole('navigation', { name: 'Workspace' });
  const courses = screen.getByRole('link', { name: 'Courses' });
  expect(courses.getAttribute('href')).toBe('/instruct' + query);
  fireEvent.click(courses);
  expect((await screen.findByRole('combobox', { name: 'Learners' })).value).toBe('sam');
  expect(screen.queryByText('Geometry')).toBeNull();
});

const sam = { id: 'sam', name: 'Sam', completed: 2, total: 4 };
const alex = { id: 'alex', name: 'Alex', completed: null, total: null };
const catalog = [
  { courseId: 'art', title: 'Drawing', learners: [sam, alex] },
  { courseId: 'math', title: 'Geometry', learners: [alex] },
  { courseId: 'english', title: 'Reading', learners: [] },
];
const listUrl = '/instruct?participantId=alex&tag=a&tag=b&day=original&studyDay=2026-12-28&return=%2Fschool';
const readCatalog = async () => ({ courses: catalog });
const readToday = async () => ({ studyDay: '2026-12-28', roster: [{ ...sam, reviewCount: 2 }, { ...alex, reviewCount: 1 }] });

function Back() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>Back</button>;
}

function courseView(initial, today = readToday, courses = readCatalog) {
  return <MemoryRouter initialEntries={[initial]}>
    <InstructApp api={{ courses, today, checkAccess: async () => true }} SchoolWorkspace={Destination} />
    <Back />
  </MemoryRouter>;
}

it('filters courses and progress by enrollment, keeping People, repeated fields and Back history independent', async () => {
  const courses = vi.fn(readCatalog);
  render(courseView(listUrl + '#work', readToday, courses));
  const filters = within(await screen.findByRole('navigation', { name: 'Learners' }));
  expect(filters.getByRole('link', { name: 'All learners 3' }).getAttribute('aria-current')).toBe('true');
  expect(filters.getByRole('link', { name: 'Alex 2' })).toBeTruthy();
  fireEvent.click(filters.getByRole('link', { name: 'Sam 1' }));
  expect(screen.queryByText('Geometry')).toBeNull();
  expect(screen.queryByText('Reading')).toBeNull();
  expect(screen.queryByText('Progress unavailable')).toBeNull();
  expect(screen.getByRole('img', { name: '2 of 4 lessons complete' })).toBeTruthy();
  const query = listUrl.slice('/instruct'.length) + '&courseLearner=sam#work';
  expect(screen.getByRole('link', { name: 'Drawing' }).getAttribute('href')).toBe('/school/teacher/curriculum/art' + query);
  expect((await screen.findByRole('link', { name: 'Needs review 2' })).getAttribute('href')).toBe('/school/teacher/queue' + query);
  const select = screen.getByRole('combobox', { name: 'Learners' });
  fireEvent.change(select, { target: { value: 'alex' } });
  expect(screen.getByText('Geometry')).toBeTruthy();
  expect(screen.queryByRole('img', { name: '2 of 4 lessons complete' })).toBeNull();
  expect(screen.getAllByText('Progress unavailable')).toHaveLength(2);
  fireEvent.click(screen.getByText('Back'));
  expect(select.value).toBe('sam');
  expect(courses).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('link', { name: /Sam 2 of 4/ }));
  await screen.findByText('/school/teacher/students/sam/courses/art' + query);
  fireEvent.click(screen.getByText('Back'));
  expect((await screen.findByRole('combobox')).value).toBe('sam');
  expect(screen.queryByText('Geometry')).toBeNull();
  fireEvent.click(screen.getByText('Back'));
  expect(screen.getByText('Reading')).toBeTruthy();
});

it('restores a learner on reload and recovers after their last enrollment disappears', async () => {
  const url = listUrl + '&courseLearner=sam#work';
  const view = render(courseView(url));
  expect((await screen.findByRole('combobox')).value).toBe('sam');
  expect(screen.queryByText('Reading')).toBeNull();
  view.rerender(courseView(url, readToday, async () => ({ courses: catalog.slice(1) })));
  expect((await screen.findByRole('combobox')).value).toBe('');
  expect(screen.getByText('Reading')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Geometry' }).getAttribute('href')).toBe('/school/teacher/curriculum/math' + listUrl.slice('/instruct'.length) + '#work');
});

it('shows courses while reviews load and replaces the list if access is revoked', async () => {
  let finish;
  const today = () => new Promise(resolve => { finish = resolve; });
  render(courseView('/instruct', today));
  await screen.findByText('Geometry');
  expect(screen.getByRole('link', { name: 'Needs review' })).toBeTruthy();
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  await act(async () => finish(null));
  await screen.findByText('Household administrator access required.');
  expect(screen.queryByText('Geometry')).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
});

it.each([
  ['failed', async () => { throw new Error('Offline'); }],
  ['partial', async () => ({ roster: [{ reviewCount: 2 }, { reviewCount: null }] })],
])('keeps the catalog and queue link without guessing a count on a %s review read', async (_, today) => {
  render(courseView('/instruct', today));
  await screen.findByText('Geometry');
  expect(screen.getByRole('link', { name: 'Needs review' }).getAttribute('href')).toBe('/school/teacher/queue');
});

it('ignores an obsolete review response when a new catalog loads', async () => {
  let finish;
  const view = render(courseView('/instruct', () => new Promise(resolve => { finish = resolve; })));
  await screen.findByText('Geometry');
  view.rerender(courseView('/instruct', readToday, async () => ({ courses: [] })));
  await screen.findByText('No courses published yet');
  await act(async () => finish(null));
  expect(screen.getByRole('link', { name: 'Needs review 3' })).toBeTruthy();
});

it('distinguishes inconsistent lesson totals from a confirmed empty review queue', async () => {
  const courses = async () => ({ courses: [{ ...catalog[0], learners: [{ ...sam, total: 1 }] }] });
  const today = async () => ({ studyDay: '2026-12-28', roster: [{ ...sam, reviewCount: 0 }] });
  render(courseView('/instruct', today, courses));
  await screen.findByRole('link', { name: 'Needs review 0' });
  expect(screen.getByRole('link', { name: 'Sam Progress unavailable' })).toBeTruthy();
});

it('keeps keyboard focus and scroll while filtering, then restores the prior scroll on Back', async () => {
  render(courseView('/instruct'));
  const select = await screen.findByRole('combobox', { name: 'Learners' });
  const main = screen.getByRole('main');
  select.focus();
  main.scrollTop = 48;
  fireEvent.keyDown(select, { key: 'ArrowDown' });
  // The DOM test environment does not implement native select keyboard actions.
  fireEvent.change(select, { target: { value: 'sam' } });
  expect(select.value).toBe('sam');
  expect(document.activeElement).toBe(select);
  expect(main.scrollTop).toBe(48);
  main.scrollTop = 12;
  fireEvent.click(screen.getByText('Back'));
  expect(select.value).toBe('');
  expect(main.scrollTop).toBe(48);
});

it.each(['teacher', 'teacher-next'])('renews admission before opening Queue from %s and retires the roster on denial', async base => {
  const check = vi.fn().mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  const school = vi.fn(url => {
    if (url.endsWith('/roster')) return Response.json([{ id: 'sample', name: 'Sam' }]);
    if (url.endsWith('/teachers')) return Response.json({ configured: true, teachers: [{ id: 'jordan', name: 'Jordan' }] });
    return Response.json({}, { status: 404 });
  });
  mount(['admin', 'instruct'], check, '/school/' + base + '/dashboard', school);
  await screen.findByRole('button', { name: 'Sam' }, { timeout: 5000 });
  fireEvent.click(screen.getByRole('button', { name: /^Queue/ }));
  // The dashboard stays while the check runs, but it cannot be used and is still the dashboard.
  const workspace = screen.getByRole('navigation', { name: 'Workspace' });
  expect(workspace.closest('[inert]')).not.toBeNull();
  expect(within(workspace).getByRole('button', { name: 'Dashboard' }).getAttribute('aria-current')).toBe('page');
  await screen.findByText('Household administrator access required.');
  expect(check).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('Sam')).toBeNull();
  expect(school.mock.calls.filter(([url]) => url.endsWith('/roster'))).toHaveLength(1);
});

it('closes admission if School rejects the roster after a successful access check', async () => {
  const school = url => url.endsWith('/teachers')
    ? Response.json({ configured: true, teachers: [{ id: 'jordan', name: 'Jordan' }] })
    : Response.json({}, { status: 403 });
  mount(['admin', 'instruct'], () => new Response(null, { status: 200 }), '/school/teacher/dashboard', school);
  await screen.findByText('Household administrator access required.');
  expect(screen.queryByRole('navigation', { name: 'Workspace' })).toBeNull();
});

async function mountLibrary(onTestFinished, deps = {}) {
  const { createTempDir, deleteDir } = await import('#system/utils/FileIO.mjs');
  const { tmpdir } = await import('node:os');
  const dir = await createTempDir(tmpdir() + '/instruct-editor-');
  onTestFinished(() => deleteDir(dir));
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.householdId = 'home';
    req.authIdentity = {
      actor: { kind: 'account', id: 'adult' }, householdId: 'home', session: { id: 'sid' },
      evidence: [{ kind: 'session', ref: 'sid', expiresAt: 100 }],
      membership: { householdId: 'home', accountId: 'adult', ageClass: 'adult', active: true, roles: ['admin'] },
    };
    next();
  });
  app.use('/api/v1/instruct', createInstructRouter({
    ...deps, scopedAuth, householdId: 'home', programPath: dir + '/library.json', runPath: dir + '/runs.json', clock: () => 1,
    schoolLearnerDirectory: { listLearners: () => [{ id: 'sam', name: 'Sam' }, { id: 'alex', name: 'Alex' }] },
    schoolReads: { courses: async () => [], materials: async () => [] },
  }));
  const posts = [];
  mount(['admin', 'instruct'], async (url, options) => {
    const post = options.method === 'POST';
    if (post) posts.push({ ...options, body: JSON.parse(options.body) });
    const response = post
      ? await request(app).post(url).set('Sec-Fetch-Site', 'same-origin').send(JSON.parse(options.body))
      : await request(app).get(url);
    return Response.json(response.body, { status: response.status });
  }, '/instruct' + suffix, null, <Back />);
  return posts;
}

it('authors and independently previews a standalone lesson through the installed Library under Courses', async ({ onTestFinished }) => {
  const posts = await mountLibrary(onTestFinished);
  const click = async (name, role = 'button') => fireEvent.click(await screen.findByRole(role, { name }));
  const input = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  expect((await screen.findByRole('link', { name: 'Library' })).getAttribute('href')).toContain('studyDay=2026-12-28&view=library#work');
  await click('Library', 'link');
  expect(await screen.findByText('No lessons or programs yet')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Courses' }).getAttribute('aria-current')).toBe('page');
  await click('New lesson', 'link');
  await screen.findByLabelText('Title');
  input('Title', 'Architecture');
  input('Instructions', 'Sketch a house');
  await click('Add cue');
  input('Cue 1', 'Trace a roof');
  input('Wait for', 'instructor');
  fireEvent.click(screen.getByLabelText('Favorite'));
  await click('Save draft');
  await screen.findByText('Draft saved.');
  await click('Preview');
  await within(await screen.findByRole('region', { name: 'Preview' })).findByText('Sketch a house');
  expect(screen.queryByText(/Trace a roof/)).toBeNull();
  await click('Publish');
  await screen.findByText(/Published revision 1/);
  await click('Adopt for new work');
  await screen.findByText('Revision 1 adopted for new work.');
  await click('Edit draft');
  input('Instructions', 'Sketch two houses');
  await click('Preview');
  await click('Publish');
  await screen.findByText(/Published revision 2/);
  input('Revision', '1');
  await click('Preview');
  await within(await screen.findByRole('region', { name: 'Preview' })).findByText('Sketch a house');
  expect(screen.queryByText('Sketch two houses')).toBeNull();
  expect(posts.every(post => post.credentials === 'same-origin' && !post.headers.Authorization)).toBe(true);
  expect(posts.filter(post => post.body.draft).map(post => post.body.draft.activities[0].slotId))
    .toEqual(Array(5).fill(posts[0].body.draft.activities[0].slotId));
  await click('All lessons and programs', 'link');
  await screen.findByText('Using revision 1');
  await click('Back');
  expect((await screen.findByLabelText('Instructions')).value).toBe('Sketch two houses');
  input('Revision', '1');
  await click('Preview');
  await within(await screen.findByRole('region', { name: 'Preview' })).findByText('Sketch a house');
  await click('Back');
  await screen.findByText('Using revision 1');
  await click('New program', 'link');
  await screen.findByLabelText('Title');
  input('Title', 'Design');
  input('Lesson title', 'Houses');
  input('Instructions', 'Sketch a mansion');
  input('Copy favorite cue', '0');
  expect(screen.getByLabelText('Cue 1').value).toBe('Trace a roof');
  expect(screen.getByLabelText('Favorite').checked).toBe(false);
  await click('Add lesson');
  fireEvent.change(screen.getAllByLabelText('Lesson title')[1], { target: { value: 'Parks' } });
  fireEvent.change(screen.getAllByLabelText('Instructions')[1], { target: { value: 'Sketch a park' } });
  fireEvent.click(screen.getByLabelText('Requires Houses'));
  await click('Preview');
  await within(await screen.findByRole('region', { name: 'Preview' })).findByText('Sketch a park');
  expect(screen.getByText('Requires Houses')).toBeTruthy();
  await click('Publish');
  await screen.findByText(/Published revision 1/);
}, 15000);

it('keeps edits across a stale submission and clears private data on denial', async () => {
  let denied = false;
  mount(['instruct', 'admin'], async (_, { method }) => {
    if (method !== 'POST') return Response.json({ programs: [], materials: [] });
    return Response.json({ error: 'Stale revision.' }, { status: denied ? 403 : 409 });
  }, '/instruct?view=library&libraryNew=lesson&libraryId=test');
  fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Draft lesson' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  await screen.findByText('Stale revision.');
  expect(screen.getByLabelText('Title').value).toBe('Draft lesson');
  denied = true;
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  await screen.findByText('Household administrator access required.');
  expect(screen.queryByDisplayValue('Draft lesson')).toBeNull();
});


it('publishes ordered choices and previews the same term in the installed Schedule and server', async ({ onTestFinished }) => {
  const posts = await mountLibrary(onTestFinished);
  const click = async (name, role = 'button') => fireEvent.click(await screen.findByRole(role, { name }));
  const input = async (label, value) => fireEvent.change(await screen.findByLabelText(label), { target: { value } });
  await click('Library', 'link');
  await click('New lesson', 'link');
  await input('Title', 'Sketching');
  await input('Instructions', 'Draw a box');
  await input('Selection', 'pick');
  await input('Without a pick', 'hold');
  await input('Selection', 'next');
  expect(screen.queryByLabelText('Without a pick')).toBeNull();
  await click('Add choice');
  await input('Choice 2 instructions', 'Draw a ball');
  await click('Preview');
  await click('Publish');
  await screen.findByText(/Published revision 1/);
  await click('Schedule', 'link');
  await input('Time zone', 'America/Los_Angeles');
  await input('Starting on', '2026-10-25');
  await input('Weekday', 'sunday');
  await click('Preview term');
  const table = await screen.findByRole('table', { name: 'Predicted choices' });
  expect(within(table).getAllByRole('columnheader')).toHaveLength(13);
  const lesson = posts.find(post => post.body.expectedRevision === 0).body.draft;
  expect(lesson.activities[0]).not.toHaveProperty('fallback');
  expect(within(table).getByRole('button', { name: /2026-11-08.*End of sequence/ })).toBeTruthy();
  await click('2026-11-01');
  await input('Move to', '2026-11-03');
  await click('Apply to preview');
  await click('2026-11-03');
  await click('Skip');
  await screen.findByText('Skipped');
  expect(within(table).getByRole('button', { name: /2026-11-08.*Draw a ball/ })).toBeTruthy();
  await click(/2026-10-25.*Draw a box/);
  await input('Change', 'once');
  await input('Choice', '1');
  await click('Apply to preview');
  await within(table).findByText('One time');
  expect(within(table).getByRole('button', { name: /2026-11-08.*Draw a box/ })).toBeTruthy();
  const previews = posts.filter(post => post.body.term);
  expect(previews).toHaveLength(4);
  expect(previews.at(-1).body.ref.revision).toBe(1);
  expect(previews.at(-1).body.term.exceptions).toHaveLength(2);
  expect(previews.at(-1).body.term.exceptions.find(edit => edit.cells)?.cells).toEqual([
    { planId: lesson.id, slotId: lesson.activities[0].slotId, kind: 'once', input: 1 },
  ]);
  expect(previews.at(-1).body.term.calendar.rollover).toBe('03:00');
}, 20000);

it('enrolls and launches an adopted lesson from Schedule using the installed household store', async ({ onTestFinished }) => {
  const posts = await mountLibrary(onTestFinished);
  const click = async (name, role = 'button') => fireEvent.click(await screen.findByRole(role, { name }));
  const input = async (label, value) => fireEvent.change(await screen.findByLabelText(label), { target: { value } });
  await click('Library', 'link');
  await click('New lesson', 'link');
  await input('Title', 'Architecture');
  await input('Instructions', 'Sketch a house');
  await click('Preview');
  await click('Publish');
  await screen.findByText(/Published revision 1/);
  await click('Adopt for new work');
  await screen.findByText('Revision 1 adopted for new work.');
  await click('Schedule', 'link');
  await input('Calendar', 'on-demand');
  await input('Opportunities', '2');
  await click('Preview term');
  await input('Learner', 'sam');
  await click('Enroll learner');
  await screen.findByText('Learner enrolled.');
  const summary = screen.getByText('Ready').closest('summary');
  fireEvent.click(summary);
  await click('Launch lesson');
  await screen.findByText('Lesson launched. Selections are fixed.');
  expect(screen.getByText('Launched')).toBeTruthy();
  expect(screen.getByText('Waiting for earlier work')).toBeTruthy();
  expect(posts.at(-1).body.key).toMatch(/:step:1$/);
  await input('Learner', 'alex');
  expect(screen.queryByText('Launched')).toBeNull();
  await click('Today', 'link');
  const reviews = within(await screen.findByRole('region', { name: 'Activity reviews' }));
  expect(await reviews.findByText('Sketch a house')).toBeTruthy();
  await click('Flag missing evidence');
  await reviews.findByText('Missing evidence');
  await click('Keep pending');
  await reviews.findByText('Waiting for another attempt');
  await click('Confirm completion');
  await reviews.findByText('No activities awaiting review.');
  expect(posts.at(-1).body).toEqual({ runId: expect.any(String), key: expect.stringMatching(/:step:1$/),
    slotId: expect.any(String), stepKey: expect.stringMatching(/:0$/), action: 'complete', expectedRevision: 4 });
  await click('Courses', 'link');
  await click('Schedule', 'link');
  await input('Learner', 'sam');
  await screen.findByText('Complete');
  expect(screen.getByText('Ready')).toBeTruthy();
}, 20000);

it('reviews unscheduled requirements and offers only missing choices on a scheduled make-up', async () => {
  const first = { id: 'circle', title: 'Circles', activities: [
    { slotId: 'shape', config: { instructions: 'Draw a circle' }, alternatives: [{ instructions: 'Draw a sphere' }] },
    { slotId: 'ink', config: { instructions: 'Use red' }, selection: 'pick' },
  ] };
  const second = { id: 'paint', title: 'Painting', activities: [
    { slotId: 'wash', config: { instructions: 'Mix a wash' }, progression: 'mastery' },
  ] };
  const version = { id: 'art', title: 'Art', revision: 1, plans: [first, second] };
  const api = {
    library: async () => ({ programs: [{ id: 'art', versions: [version] }], materials: [] }),
    enrollments: async () => ({
      learners: [{ id: 'sam', name: 'Sam' }],
      runs: [{ runId: 'run', participantId: 'sam', title: 'Art', revision: 3, ref: { id: 'art', revision: 1 },
        term: { exceptions: [] }, unallocated: [{ planId: 'paint', title: 'Painting' }],
        entries: [{ key: 'run:2026-12-25:1', planId: 'circle', title: 'Circles', makeup: true,
          effectiveDate: '2026-12-27', originalDate: '2026-12-25', state: 'ready', rows: [
            { slotId: 'shape', selection: 0, reason: 'next', config: first.activities[0].config },
            { slotId: 'ink', selection: null, reason: 'request', config: null },
          ] }],
      }],
    }),
  };
  render(<MemoryRouter initialEntries={['/instruct?view=schedule']}><InstructApp api={api} /></MemoryRouter>);
  fireEvent.click((await screen.findByText('Ready')).closest('summary'));
  expect(screen.getByText('Make-up')).toBeTruthy();
  expect(screen.getAllByLabelText('Published choice')).toHaveLength(1);
  expect(screen.queryByText('Draw a sphere')).toBeNull();
  expect(screen.queryByText('Mark missed')).toBeNull();
  fireEvent.click(screen.getByText('Review unscheduled lessons (1)'));
  expect(screen.getByRole('heading', { name: 'Painting' })).toBeTruthy();
  expect(screen.getByText('Mix a wash · Advance on mastery')).toBeTruthy();
});

it('blocks stale review actions, retries from a fresh read and clears Today on revocation', async () => {
  const review = { runId: 'run', key: 'run:step:1', slotId: 'scale', stepKey: 'lesson:scale:0', revision: 2,
    title: 'Scale study', activity: 'Play an arpeggio', participantId: 'sam', name: 'Sam', position: 1,
    reason: 'waiting', policy: 'mastery', actions: ['missing'] };
  const reviews = vi.fn().mockResolvedValueOnce({ items: [review] })
    .mockResolvedValueOnce({ items: [{ ...review, revision: 3, reason: 'regrade', actions: ['acknowledge'] }] });
  const resolveReview = vi.fn().mockResolvedValueOnce({ error: 'Stale decision' }).mockResolvedValueOnce(null);
  const api = { today: readToday, reviews, resolveReview };
  render(<MemoryRouter initialEntries={['/instruct?view=today']}><InstructApp api={api} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Flag missing evidence' }));
  await screen.findByText('Stale decision');
  expect(screen.getByRole('button', { name: 'Flag missing evidence' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh reviews' }));
  await screen.findByText('Grade changed');
  fireEvent.click(screen.getByRole('button', { name: 'Keep recorded progress' }));
  await screen.findByText('Household administrator access required.');
  expect(screen.queryByText('Play an arpeggio')).toBeNull();
  expect(screen.queryByText('Sam')).toBeNull();
  expect(resolveReview.mock.calls[1][0]).toMatchObject({ action: 'acknowledge', expectedRevision: 3 });
});

it('offers an explicit logged switch to the confirmed successor on a launched mastery repeat', async () => {
  const piece = { slotId: 'piece', selection: 'next', progression: 'mastery',
    config: { instructions: 'Piece A' }, alternatives: [{ instructions: 'Piece B' }, { instructions: 'Piece C' }] };
  const key = 'run:2026-12-25:1';
  const enrollmentAction = vi.fn(async () => ({ runId: 'run', revision: 5 }));
  const api = {
    library: async () => ({ programs: [{ id: 'music', versions: [{ id: 'music', revision: 1, activities: [piece] }] }] }),
    enrollments: async () => ({
      learners: [{ id: 'sam', name: 'Sam' }],
      runs: [{ runId: 'run', participantId: 'sam', title: 'Music', revision: 4, ref: { id: 'music', revision: 1 },
        term: { exceptions: [] }, entries: [{ key, planId: 'music', title: 'Music', effectiveDate: '2026-12-25',
          originalDate: '2026-12-25', state: 'launched', rows: [enrollmentAction.mock.calls.length
            ? { slotId: 'piece', selection: 1, reason: 'adjusted', config: piece.alternatives[0] }
            : { slotId: 'piece', selection: 0, reason: 'next', config: piece.config, successor: 1 }] }] }],
    }),
    enrollmentAction,
  };
  render(<MemoryRouter initialEntries={['/instruct?view=schedule&assignmentId=' + key]}><InstructApp api={api} /></MemoryRouter>);
  await screen.findByText(/Activity · Piece A/);
  expect(screen.queryByText(/Piece C/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Switch to Piece B' }));
  await screen.findByText(/Piece B · Logged adjustment/);
  expect(enrollmentAction.mock.calls[0].slice(0, 2)).toEqual(['adjust', { key, slotId: 'piece', runId: 'run', input: 1, expectedRevision: 4 }]);
  expect(screen.queryByRole('button', { name: 'Switch to Piece B' })).toBeNull();
});

it('prepares a lesson without a call, locks double taps and drops controls on lost lesson access', async () => {
  const sockets = [];
  class Socket {
    readyState = 1;
    frames = [];
    constructor(url, protocol) {
      expect(protocol).toBe('instruct.v1');
      expect(url).toMatch(/\/ws$/);
      sockets.push(this);
      queueMicrotask(() => this.onopen?.());
    }
    close() { this.readyState = 3; }
    send(message) { this.frames.push(JSON.parse(message)); }
    receive(frame) { this.onmessage({ data: JSON.stringify(frame) }); }
  }
  vi.stubGlobal('WebSocket', Socket);
  const submitted = [];
  mount(['admin', 'instruct'], async (url, options) => {
    expect(url).toBe('/api/v1/instruct/sessions');
    if (options.method === 'POST') {
      submitted.push(JSON.parse(options.body));
      return Response.json({ sessionId: 'lesson' });
    }
    return Response.json({ sessions: [] });
  }, '/instruct?view=live');
  fireEvent.change(await screen.findByLabelText('Instructions'), { target: { value: 'Draw a circle' } });
  fireEvent.click(screen.getByText('Prepare lesson'));
  await vi.waitFor(() => expect(sockets.length).toBe(1));
  expect(submitted).toEqual([{ mode: 'instructor-led', instructions: 'Draw a circle' }]);
  const [ws] = sockets;
  expect(ws.frames).toEqual([{ type: 'observe', sessionId: 'lesson' }]);
  const snapshot = { type: 'snapshot', sessionId: 'lesson', title: 'Local lesson', state: 'ready', revision: 1,
    participantId: 'sam', name: 'You', cue: 'Draw a circle', mode: 'instructor-led', control: 'available', canDirect: true };
  act(() => ws.receive({ ...snapshot, canDirect: false }));
  expect(screen.queryByText('Take control')).toBeNull();
  act(() => ws.receive(snapshot));
  fireEvent.click(screen.getByText('Take control'));
  act(() => {
    ws.receive({ ...snapshot, control: 'mine', pending: true });
    ws.receive({ type: 'acquire', status: 'accepted', generation: 'lease' });
  });
  fireEvent.click(screen.getByText('Check receipt'));
  expect(ws.frames.at(-1)).toEqual({ type: 'refresh', sessionId: 'lesson', generation: 'lease' });
  act(() => {
    ws.receive({ ...snapshot, control: 'mine', pending: false });
    ws.receive({ type: 'refresh', status: 'accepted' });
  });
  const start = screen.getByText('Start');
  fireEvent.click(start);
  fireEvent.click(start);
  expect(ws.frames.filter(row => row.type === 'direct')).toEqual([expect.objectContaining({
    action: 'start', sessionId: 'lesson', generation: 'lease', sequence: 1, revision: 1,
  })]);
  act(() => ws.onclose({ code: 1008 }));
  expect(screen.getByRole('alert').textContent).toMatch(/closed on this screen/);
  expect(screen.queryByText('Draw a circle')).toBeNull();
});

it('publishes a native Piano scale with an instructor decision through the installed Library', async ({ onTestFinished }) => {
  const posts = await mountLibrary(onTestFinished, { pianoAttemptStore: { get: vi.fn(), save: vi.fn() } });
  const click = async (name, role = 'button') => fireEvent.click(await screen.findByRole(role, { name }));
  const input = async (label, value) => fireEvent.change(await screen.findByLabelText(label), { target: { value } });
  await click('Library', 'link');
  await click('New lesson', 'link');
  await input('Title', 'Warm up');
  await input('Material', 'piano.exercise');
  await input('Scale', 'scale-G');
  await input('Preview mode', 'instructor-led');
  await click('Preview');
  await screen.findByText('G major scale');
  await click('Publish');
  await screen.findByText(/Published revision 1/);
  expect(posts.at(-1).body.draft.activities[0]).toMatchObject({
    provider: 'piano.exercise', progression: 'instructor', config: { material: { owner: 'piano', id: 'scale-G', revision: '1' } },
  });
});

it.each(['one score', 'two scores'])('keeps passage editors attached to their choices when moving and removing rows (%s)', async count => {
  const scores = ['First', 'Second'].map(title => ({ id: 'files:docs/sheet-music/studies/' + title + '.musicxml', title }));
  const first = scores[0].id, second = count === 'one score' ? first : scores[1].id;
  const revision = 'b'.repeat(64);
  const xml = '<score-partwise><part id="one">' + [1, 2, 3, 4].map(number => '<measure number="' + number +
    '"><note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration></note></measure>').join('') + '</part></score-partwise>';
  const choice = (id, bars) => ({ material: { owner: 'piano', id, revision: revision + ':' + bars } });
  const draft = { id: 'study', title: 'Study', activities: [{ slotId: 'drill', provider: 'piano.passage',
    config: choice(first, '1-1'), alternatives: [choice(first, '1-2'), choice(second, '3-4')] }] };
  let saved;
  mount(['admin', 'instruct'], async (url, options) => {
    if (url.endsWith('/library')) return Response.json({ programs: [{ id: draft.id, revision: 1, draft, versions: [] }], materials: [] });
    if (url.endsWith('/scores')) return Response.json({ scores, folders: [] });
    if (url.includes('/scores?')) return Response.json({ id: new URL(url, 'http://local').searchParams.get('id'), xml, revision });
    if (url.endsWith('/draft')) {
      saved = JSON.parse(options.body).draft;
      return Response.json({ id: draft.id, revision: 2 });
    }
    return Response.json([]);
  }, '/instruct?view=library&libraryId=study');
  await screen.findByText('Selected bars 3-4', {}, { timeout: 5000 });
  const values = label => screen.getAllByLabelText(label).map(field => field.value);
  expect(values('Last bar')).toEqual(['1', '2', '4']);
  fireEvent.click(screen.getByText('Move up'));
  expect(values('Sheet music')).toEqual([first, second, first]);
  expect(values('First bar')).toEqual(['1', '3', '1']);
  expect(values('Last bar')).toEqual(['1', '4', '2']);
  fireEvent.change(screen.getAllByLabelText('Last bar')[2], { target: { value: '3' } });
  fireEvent.click(screen.getAllByText('Remove choice')[0]);
  expect(values('Sheet music')).toEqual([first, first]);
  expect(values('First bar')).toEqual(['1', '1']);
  expect(values('Last bar')).toEqual(['1', '3']);
  fireEvent.click(screen.getByText('Use bars 1-3'));
  fireEvent.click(screen.getByText('Save draft'));
  await screen.findByText('Draft saved.');
  expect(saved.activities[0].alternatives).toEqual([choice(first, '1-3')]);
});

it('opens a pending native assignment once and waits for explicit handoff acceptance and resume', async () => {
  const frames = [];
  const ws = { readyState: 1, send: message => frames.push(JSON.parse(message)), close: vi.fn() };
  const snapshot = { type: 'snapshot', sessionId: 'lesson', title: 'Drawing', mode: 'supervised', participantId: 'sam',
    assignmentId: 'run:step:1', name: 'Sam', state: 'paused', revision: 3, control: 'busy', canDirect: true };
  const api = {
    sessions: vi.fn(), enrollments: vi.fn(),
    hostAssignments: async host => host === 'school' && { participantId: 'sam', assignments: [
      { title: 'Drawing', assignmentId: snapshot.assignmentId, position: 1,
        continuation: { sessionId: 'lesson', provider: 'school.lesson', handoff: true, state: 'paused' } },
    ] },
    lessonSocket: () => ws,
  };
  render(<MemoryRouter initialEntries={['/app/school']}><ParticipantAssignments api={api} host="school" /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Drawing · Step 1' }));
  expect(api.sessions).not.toHaveBeenCalled();
  expect(api.enrollments).not.toHaveBeenCalled();
  const frame = data => act(() => ws.onmessage({ data: JSON.stringify(data) }));
  act(() => ws.onopen());
  frame({ ...snapshot, handoff: { token: 'private' } });
  expect(frames).toEqual([{ type: 'observe', sessionId: 'lesson', assignmentId: snapshot.assignmentId }]);
  fireEvent.click(screen.getByText('Accept handoff'));
  expect(frames.at(-1)).toEqual({ type: 'redeem', sessionId: 'lesson', token: 'private' });
  frame({ ...snapshot, control: 'mine' });
  frame({ type: 'redeem', status: 'accepted', generation: 'new' });
  expect(frames).toHaveLength(2);
  fireEvent.click(screen.getByText('Resume'));
  expect(frames.at(-1)).toMatchObject({ type: 'direct', action: 'resume', sequence: 1, revision: 3, generation: 'new' });
});

it.each(['school', 'piano', 'fitness'])('launches a new assignment inside %s with only the participant list', async host => {
  const api = {
    hostAssignments: vi.fn(async () => ({ participantId: 'sam', assignments: [
      { title: 'Session', assignmentId: 'run:step:1', revision: 5, position: 1 },
    ] })),
    openSession: vi.fn(async () => ({ sessionId: 'new' })),
    lessonSocket: vi.fn(() => ({ close: vi.fn() })),
  };
  const Panel = props => <ParticipantAssignments api={api} {...props} />;
  render(<MemoryRouter initialEntries={['/app/' + host]}>
    <AssignmentContext.Provider value={Panel}><AssignmentLauncher host={host} /></AssignmentContext.Provider>
    <Destination />
  </MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'My assignments' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Session · Step 1' }));
  await screen.findByText('All assignments');
  expect(screen.getByText('/app/' + host)).toBeTruthy();
  expect(api.hostAssignments).toHaveBeenCalledWith(host, expect.anything());
  expect(api.openSession).toHaveBeenCalledWith({ mode: 'supervised', participant: true, assignmentId: 'run:step:1',
    expectedRevision: 5 }, expect.anything());
  expect(api.lessonSocket).toHaveBeenCalledOnce();
});

it.each(['/instruct?view=library', '/school/teacher/dashboard', '/school/teacher-next/learner/other'])(
  'only shows assigned courses for a designated account at %s', async url => {
    vi.stubGlobal('WebSocket', class {
      constructor() { queueMicrotask(() => this.onopen()); }
      send() {}
      close() {}
    });
    const native = vi.fn();
    const read = vi.fn(async () => Response.json({ courses: [
      { runId: 'r', participantId: 'a', name: 'Sam', discipline: 'piano', title: 'Scales', progress: { completed: 1, total: 2 } },
    ] }));
    mount(['instruct'], read, url, native);
    expect(await screen.findByText('Scales')).toBeTruthy();
    expect(screen.getByText('1 of 2 lessons')).toBeTruthy();
    expect(screen.queryByText('Tools')).toBeNull();
    expect(screen.queryByText('Library')).toBeNull();
    expect(screen.queryByText('Observe lesson')).toBeNull();
    expect(read.mock.calls.map(([path]) => path)).toEqual(['/api/v1/instruct/assigned']);
    expect(native).not.toHaveBeenCalled();
  });

it('discards idle assigned courses and rechecks before retrying a revoked view', async () => {
  const sockets = [];
  vi.stubGlobal('WebSocket', class {
    constructor() { sockets.push(this); queueMicrotask(() => this.onopen()); }
    send = vi.fn();
    close = vi.fn();
  });
  const read = vi.fn().mockResolvedValueOnce(Response.json({ courses: [
    { runId: 'run', participantId: 'a', name: 'Alex', discipline: 'instruct', title: 'Drawing' },
  ] })).mockResolvedValueOnce(Response.json({}, { status: 403 }));
  mount(['instruct'], read, '/instruct');
  expect(await screen.findByText('Drawing')).toBeTruthy();
  expect(sockets[0].send).toHaveBeenCalledWith(JSON.stringify({ type: 'watch' }));
  act(() => sockets[0].onclose({ code: 1008 }));
  expect(await screen.findByText('Course access ended.')).toBeTruthy();
  expect(screen.queryByText('Drawing')).toBeNull();
  expect(screen.queryByText('Alex')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(await screen.findByText('Course access ended.')).toBeTruthy();
  expect(screen.queryByText('Drawing')).toBeNull();
});

it('mounts scoped guardian oversight in People and confirms one revocation', async () => {
  let rows = [{ id: 'g', personId: 't', name: 'Taylor', resourceId: 'run', title: 'Geometric drawing',
    condition: 'standing', active: true, actions: ['activity'], effective: ['activity'], effect: 'allow',
    canRevoke: true, startsAt: 1, expiresAt: 2100000000000 }];
  const api = {
    today: async () => ({ studyDay: '2026-12-29', roster: [{ id: 'a', name: 'Alex' }] }),
    person: async () => ({ participantId: 'a', studyDay: '2026-12-29', week: [{ day: '2026-12-29' }] }),
    relationships: vi.fn(async () => ({ relationships: rows })),
    revoke: vi.fn(async ({ grantId }) => { rows = []; return { grantId, revokedAt: 100 }; }),
  };
  render(<MemoryRouter initialEntries={['/instruct?view=people']}><InstructApp api={api} /></MemoryRouter>);
  const oversight = within(await screen.findByRole('region', { name: 'Guardian oversight' }));
  expect(await oversight.findByText('Taylor')).toBeTruthy();
  expect(oversight.getByText('Geometric drawing')).toBeTruthy();
  expect(oversight.getByRole('link', { name: /Admin Access/ }).getAttribute('href')).toBe('/admin/access');
  fireEvent.click(oversight.getByRole('button', { name: 'Revoke access' }));
  expect(api.revoke).not.toHaveBeenCalled();
  fireEvent.click(oversight.getByRole('button', { name: 'Confirm revoke' }));
  expect(await oversight.findByText('Access revoked.')).toBeTruthy();
  expect(api.revoke).toHaveBeenCalledWith({ grantId: 'g' });
  expect(oversight.queryByText('Taylor')).toBeNull();
});

it('shows Stop for notified observation, announces only approved direction and rejects one-time viewing', async () => {
  const sockets = [];
  const grant = { id: 'n', personId: 't', name: 'Taylor', resourceId: 'run', title: 'Drawing',
    condition: 'notify', active: true, actions: ['activity', 'direct'], effective: ['activity'], effect: 'allow',
    sessionId: 'lesson', state: 'ready', observationApproved: true, directionApproved: false,
    canStop: true, canAccept: true, startsAt: 1, expiresAt: 2100000000000 };
  const api = {
    today: async () => ({ studyDay: '2026-12-29', roster: [{ id: 'a', name: 'Alex' }] }),
    person: async () => ({ participantId: 'a', studyDay: '2026-12-29', week: [{ day: '2026-12-29' }] }),
    relationships: async () => ({ relationships: [grant, { ...grant, id: 'one', condition: 'per-action', name: 'Avery',
      actions: ['activity'], effective: [], canAccept: false, observationApproved: false, directionApproved: false, unsupportedObservation: true }] }),
    lessonSocket: () => {
      const socket = { send: vi.fn(), close: vi.fn() };
      sockets.push(socket);
      return socket;
    },
    consent: vi.fn(async () => { grant.directionApproved = true; return { grantId: 'n', decision: 'accept' }; }),
  };
  render(<MemoryRouter initialEntries={['/instruct?view=people']}><InstructApp api={api} /></MemoryRouter>);
  const view = within(await screen.findByRole('region', { name: 'Guardian oversight' }));
  expect(await view.findByText('One-time observation isn’t supported.')).toBeTruthy();
  expect(sockets).toHaveLength(1);
  const receive = frame => act(() => sockets[0].onmessage({ data: JSON.stringify({ sessionId: 'lesson', ...frame }) }));
  receive({ type: 'attending', token: 'ticket', state: 'ready', notices: ['t'] });
  expect(view.queryByText('Allow start once')).toBeNull();
  expect(view.getByRole('button', { name: 'Stop access' })).toBeTruthy();
  expect(view.queryByText(/Guest director/)).toBeNull();
  fireEvent.click(view.getByRole('button', { name: 'Allow direction' }));
  expect(await view.findByText('Guest director disconnected')).toBeTruthy();
  receive({ type: 'presence', directorPresent: true });
  expect(view.getByText('Guest director connected')).toBeTruthy();
  receive({ type: 'presence', directorPresent: false });
  expect(view.getByText('Guest director disconnected')).toBeTruthy();
  expect(view.getByRole('button', { name: 'Stop access' })).toBeTruthy();
});

it('reconciles director presence after a different participant tab accepts the same grant', async () => {
  const sockets = [];
  let approved = true, connected = true;
  const record = () => ({ id: 'g', personId: 't', name: 'Taylor', resourceId: 'run', title: 'Drawing',
    condition: 'accepted-session', active: true, actions: ['activity', 'direct'], effective: approved ? ['direct'] : [],
    sessionId: 'lesson', state: 'ready', directionApproved: approved, directorPresent: connected,
    canStop: true, canAccept: true, startsAt: 1, expiresAt: 2100000000000 });
  const api = {
    today: async () => ({ studyDay: '2026-12-29', roster: [{ id: 'a', name: 'Alex' }] }),
    person: async () => ({ participantId: 'a', studyDay: '2026-12-29', week: [{ day: '2026-12-29' }] }),
    relationships: vi.fn(async () => ({ relationships: [record()] })),
    lessonSocket() {
      const socket = { send: vi.fn(), close: vi.fn() };
      sockets.push(socket);
      return socket;
    },
    consent: vi.fn(async ({ grantId, decision }) => {
      approved = decision === 'accept';
      connected = false;
      return { grantId, decision };
    }),
  };
  const tab = () => within(render(<MemoryRouter initialEntries={['/instruct?view=people']}>
    <InstructApp api={api} />
  </MemoryRouter>).container);
  const receive = (index, frame) => act(() => sockets[index].onmessage({ data: JSON.stringify({ sessionId: 'lesson', ...frame }) }));
  const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    const first = tab();
    await first.findByText('Guest director connected');
    const second = tab();
    await second.findByText('Guest director connected');
    fireEvent.click(first.getByRole('button', { name: 'Stop access' }));
    await first.findByText('Access stopped.');
    receive(0, { type: 'withdrawn' });
    await tick();
    receive(1, { type: 'attending', token: 'other-tab', state: 'ready' });
    fireEvent.click(second.getByRole('button', { name: 'Allow direction' }));
    await second.findByText('Guest director disconnected');
    connected = true;
    receive(1, { type: 'presence', directorPresent: true });
    expect(second.getByText('Guest director connected')).toBeTruthy();
    await tick();
    expect(first.getByText('Guest director connected')).toBeTruthy();
    expect(sockets).toHaveLength(2);
    // The second tab's live update arrives before its older overview.
    let finish;
    const stale = record();
    api.relationships.mockImplementationOnce(async () => ({ relationships: [stale] }))
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await tick();
    connected = false;
    receive(1, { type: 'presence', directorPresent: false });
    await act(async () => finish({ relationships: [stale] }));
    expect(second.getByText('Guest director disconnected')).toBeTruthy();
    await tick();
    expect(first.getByText('Guest director disconnected')).toBeTruthy();
    expect(second.getByText('Guest director disconnected')).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

it.each(['school', 'piano', 'fitness'])('keeps signed participant work inside the installed %s launcher', async host => {
  const auth = { householdId: 'home', accountId: 'learner', personId: 'person', sessionId: 'sid', apps: ['settings'] };
  const fetch = vi.fn(async url => url === '/api/v1/auth/me' ? Response.json(auth) : new Response(null, { status: 403 }));
  vi.stubGlobal('fetch', fetch);
  const frames = [];
  const sockets = [];
  vi.stubGlobal('WebSocket', class {
    constructor(url, protocol) {
      this.protocol = protocol;
      sockets.push(this);
      this.readyState = 1;
      queueMicrotask(() => this.onopen());
    }
    send = raw => frames.push(JSON.parse(raw));
    close = vi.fn();
  });
  render(<MemoryRouter initialEntries={['/app/' + host]}>
    <AssignmentContext.Provider value={Assignments}><AssignmentLauncher host={host} /></AssignmentContext.Provider>
    <Destination />
  </MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'My assignments' }));
  await vi.waitFor(() => expect(frames).toEqual([{ type: 'assignments', host }]));
  const [ws] = sockets;
  expect(ws.protocol).toBe('instruct.participant.v1');
  const receive = (guidance, decision) => act(() => ws.onmessage({ data: JSON.stringify({
    type: 'assignments', decision, assignments: [{ assignmentId: 'one', title: 'Practice', state: 'ready', position: 1, guardianPresent: true,
      ...(host === 'school' && { instructions: 'Draw a circle.' }), guidance }],
  }) }));
  receive([]);
  expect(screen.getByText('Guardian present')).toBeTruthy();
  expect(screen.getByText('Practice')).toBeTruthy();
  expect(screen.getByText('/app/' + host)).toBeTruthy();
  expect(fetch.mock.calls.every(([url]) => url === '/api/v1/auth/me')).toBe(true);
  if (host === 'school') {
    const offer = { instructor: 'Taylor', condition: 'accepted-session', token: 'one', approved: false };
    receive([offer]);
    expect(screen.getByText('Draw a circle.')).toBeTruthy();
    expect(screen.getByText('Taylor')).toBeTruthy();
    expect(frames).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(frames.at(-1)).toEqual({ type: 'decline', token: 'one' });
    receive([{ ...offer, token: 'two' }], 'decline');
    expect(screen.getByText('Guidance declined.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Accept guidance' }));
    expect(frames.at(-1)).toEqual({ type: 'accept', token: 'two' });
    const active = { ...offer, approved: true, directorPresent: true, token: 'three' };
    receive([active, { ...offer, instructor: 'Riley', token: 'another' }], 'accept');
    expect(screen.getByText('Guest director connected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(frames.at(-1)).toEqual({ type: 'decline', token: 'another' });
    fireEvent.click(screen.getByRole('button', { name: 'Stop guidance' }));
    expect(frames.at(-1)).toEqual({ type: 'stop', token: 'three' });
    const acknowledge = (decision, token) => act(() => ws.onmessage({ data: JSON.stringify({
      type: 'withdrawal', decision, token,
    }) }));
    acknowledge('stale', 'three');
    receive([{ ...active, token: 'four' }]);
    expect(screen.getByText('Guidance changed. Check the current approval.')).toBeTruthy();
    expect(screen.queryByText('Guidance stopped.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Stop guidance' }));
    expect(frames.at(-1)).toEqual({ type: 'stop', token: 'four' });
    acknowledge('stop', 'four');
    expect(screen.getByText('Guidance stopped.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Stop guidance' })).toBeNull();
  }
  act(() => ws.onclose());
  expect(screen.queryByText('Practice')).toBeNull();
  expect(screen.queryByText('Taylor')).toBeNull();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
});
