import { act, fireEvent, render, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { MemoryRouter, Route, Routes, Link, useNavigate } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { Exercises } from './Exercises.jsx';
import { pianoLearningApi as api } from './pianoLearningApi.js';

const info = vi.hoisted(() => vi.fn());
vi.mock('../../../../../../../frontend/src/lib/ui/createAppLogger.js', () => ({ createAppLogger: () => ({ info }) }));
let player;
vi.mock('../../PianoUserContext.jsx', () => ({
  usePianoUser: () => ({ currentUser: player, currentProfile: { name: player } }),
}));
vi.mock('../../../ask/AskSession.jsx', () => ({ default: () => null }));
vi.mock('./ExerciseNotation.jsx', () => ({ ExercisePreview: () => <div>Preview</div> }));
vi.mock('./pianoLearningApi.js', () => ({
  pianoLearningApi: { catalog: vi.fn(), learning: vi.fn(), program: vi.fn(), seed: vi.fn(), instances: vi.fn(), enroll: vi.fn(), unenroll: vi.fn() },
}));

const ok = data => ({ ok: true, data });
const known = ok({
  programs: [{ id: 'old', title: 'Known program', steps: [] }],
  available_programs: [{ id: 'demo', featured: true, title: 'Demo' }],
});
const catalog = ok({ categories: [], totals: { seeds: 1, variants: 1 }, seeds: [
  { id: 'seed', title: 'Study', category: 'one', hands: ['right'], level_min: 1, level_max: 1 },
] });
const view = (path = '', links = null) => (
  <MemoryRouter initialEntries={['/exercises' + path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    {links}
    <Routes><Route path="/exercises/*" element={<Exercises />} /></Routes>
  </MemoryRouter>
);
const events = id => info.mock.calls.filter(([name, data]) => name === 'ui.loading.complete' && data.componentId === id)
  .map(([, data]) => [data.regionId, data.waitType, data.outcome]);

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  player = 'First';
  api.learning.mockResolvedValue(known);
  api.catalog.mockResolvedValue(catalog);
  api.enroll.mockResolvedValue(ok({}));
});

it('starts a separate wait for each learner, including a switch back before completion', async () => {
  const second = Promise.withResolvers();
  const first = Promise.withResolvers();
  const page = render(view());
  await screen.findByText('Known program');
  api.learning.mockReturnValueOnce(second.promise).mockReturnValueOnce(first.promise);
  player = 'Second';
  page.rerender(view());
  expect(screen.queryByText('Known program')).toBeNull();
  // Let the second request start so it really does arrive out of order.
  await act(async () => {});
  expect(api.learning).toHaveBeenLastCalledWith('Second');
  player = 'First';
  page.rerender(view());
  expect(screen.queryByText('Known program')).toBeNull();
  await act(async () => first.resolve(ok({ programs: [] })));
  await act(async () => second.resolve(known));
  expect(screen.queryByText('Known program')).toBeNull();
  expect(events('ExerciseDashboard').filter(([region]) => region === 'practice')).toEqual([
    ['practice', 'api', 'loaded'], ['practice', 'api', 'cancelled'], ['practice', 'api', 'empty'],
  ]);
});

it.each(['learning', 'catalog'])('keeps known content when %s refresh fails and retries only that read', async method => {
  render(view());
  await screen.findByText('Known program');
  api[method].mockResolvedValueOnce({ ok: false, status: 503 });
  fireEvent.click(screen.getByText('Start program'));
  const retry = await screen.findByText('Retry');
  expect(screen.getByText('Known program')).toBeVisible();
  expect(screen.getByText('See all 1')).toBeVisible();
  expect(document.querySelector('.ds-slot--loading')).toBeNull();
  await act(async () => fireEvent.click(retry));
  expect(events('ExerciseDashboard').filter(([, type]) => type === 'refresh').map(([, , result]) => result).sort())
    .toEqual(['failed', 'loaded', 'loaded']);
  expect(api[method]).toHaveBeenCalledTimes(3);
});

it('removes denied progress and keeps the public library', async () => {
  render(view());
  await screen.findByText('Known program');
  api.learning.mockResolvedValueOnce({ ok: false, status: 403 });
  fireEvent.click(screen.getByText('Start program'));
  await screen.findByRole('alert');
  expect(screen.queryByText('Known program')).toBeNull();
  expect(screen.getByText('See all 1')).toBeVisible();
});

it('keeps filters through library failure, retry and learner replacement', async () => {
  api.catalog.mockResolvedValueOnce({ ok: false, status: 503 });
  api.learning.mockResolvedValueOnce(ok({ catalog_progress: { seed: { passed: true } } }));
  const page = render(view('/browse'));
  const input = screen.getByRole('searchbox');
  fireEvent.click(await screen.findByText('Retry'));
  await screen.findByText('Passed', { selector: 'span' });
  player = 'Second';
  page.rerender(view('/browse'));
  expect(screen.queryByText('Passed', { selector: 'span' })).toBeNull();
  await screen.findByText('Study');
  expect(screen.getByRole('searchbox')).toBe(input);
});

it('settles a failed program and retries into an empty roadmap', async () => {
  api.program.mockRejectedValueOnce(new Error()).mockResolvedValue(ok({ title: 'Track', steps: [] }));
  render(view('/program/demo'));
  fireEvent.click(await screen.findByText('Retry'));
  await screen.findByText('No exercises in this program');
  expect(events('ExerciseProgram').map(([, , result]) => result)).toEqual(['failed', 'empty']);
});

it('does not render notation for an empty instance envelope', async () => {
  api.seed.mockResolvedValue(ok({ title: 'Study' }));
  api.instances.mockResolvedValue(ok({ instances: [] }));
  render(view('/item/seed'));
  await screen.findByText('No playable variants');
  expect(events('ExerciseDetail')).toContainEqual(['variants', 'api', 'empty']);
});

it('restores only the active learner’s filter text and keeps the same input', async () => {
  localStorage.setItem('piano:exercise-filters:Second', 'q=Study');
  const page = render(view('/browse'));
  await screen.findByText('Study');
  const box = screen.getByRole('searchbox');
  await act(async () => fireEvent.change(box, { target: { value: 'private' } }));
  player = 'Second';
  page.rerender(view('/browse'));
  expect(box.value).toBe('Study');
  await screen.findByText('Study');
  expect(localStorage.getItem('piano:exercise-filters:Second')).toBe('q=Study');
});

it.each(['item', 'program'])('drops the previous %s immediately and ignores a late answer', async kind => {
  const delayed = Promise.withResolvers();
  const read = kind === 'item' ? api.seed : api.program;
  const result = title => ok({ title, steps: [] });
  read.mockResolvedValueOnce(result('Initial')).mockReturnValueOnce(delayed.promise).mockResolvedValueOnce(result('Latest'));
  api.instances.mockResolvedValue(ok({ instances: [{ axes: {}, id: 'x' }] }));
  render(view('/' + kind + '/first', <>
    <Link to={`/exercises/${kind}/slow`}>Slow</Link>
    <Link to={`/exercises/${kind}/latest`}>Latest link</Link>
  </>));
  await screen.findByText('Initial');
  await act(async () => fireEvent.click(screen.getByText('Slow')));
  expect(screen.queryByText('Initial')).toBeNull();
  expect(document.querySelector('.ds-slot--loading')).toBeVisible();
  await act(async () => fireEvent.click(screen.getByText('Latest link')));
  await screen.findByText('Latest');
  await act(async () => delayed.resolve(result('Stale')));
  expect(screen.queryByText('Stale')).toBeNull();
  expect(screen.getByText('Latest')).toBeVisible();
});

it('offers practice while progress is pending, and removes a challenge on switch', async () => {
  const progress = Promise.withResolvers();
  api.learning.mockReturnValueOnce(progress.promise).mockResolvedValueOnce({ ok: false, status: 503 });
  api.seed.mockResolvedValue(ok({ title: 'Study' }));
  api.instances.mockResolvedValue(ok({ instances: [{ axes: {}, id: 'x' }] }));
  const page = render(view('/item/seed'));
  await screen.findByText('Practice free');
  expect(page.container.querySelector('.piano-exercises__variant-panel .ds-slot--loading')).toBeVisible();
  await act(async () => progress.resolve(ok({ programs: [{ id: 'demo', steps: [
    { id: 'step', state: 'current', requirement: { exercise_id: 'x' } },
  ] }] })));
  expect(screen.getByText('Pass challenge')).toBeVisible();
  player = 'Second';
  page.rerender(view('/item/seed'));
  expect(screen.queryByText('Pass challenge')).toBeNull();
  await screen.findByText('Retry');
  expect(screen.getByText('Practice free')).toBeVisible();
  expect(events('ExerciseDetail')).toEqual([
    ['variants', 'api', 'loaded'], ['challenge', 'api', 'loaded'], ['challenge', 'api', 'failed'],
  ]);
});

function HistoryBack() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>History back</button>;
}

it.each(['history', 'detail'])('rejects another learner’s query on the first %s return commit', async route => {
  api.seed.mockResolvedValue(ok({ title: 'Detail' }));
  api.instances.mockResolvedValue(ok({ instances: [] }));
  localStorage.setItem('piano:exercise-filters:Second', 'q=Stu');
  const seen = [];
  const capture = () => {
    const box = document.querySelector('input[type="search"]');
    if (player === 'Second' && box) seen.push(box.value);
  };
  const tree = () => <Profiler id="filters" onRender={capture}>{view('/browse?q=S', <HistoryBack />)}</Profiler>;
  const page = render(tree());
  await screen.findByText('Study');
  expect(screen.getByRole('searchbox')).toHaveValue('S');
  await act(async () => fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'St' } }));
  if (route === 'detail') {
    fireEvent.click(screen.getByText('Study'));
    await screen.findByText('Detail');
  }
  player = 'Second';
  await act(async () => page.rerender(tree()));
  seen.length = 0;
  await act(async () => fireEvent.click(screen.getByText('History back')));
  expect(seen.length).toBeGreaterThan(0);
  expect(new Set(seen)).toEqual(new Set(['Stu']));
  expect(localStorage.getItem('piano:exercise-filters:Second')).toBe('q=Stu');
  expect(localStorage.getItem('piano:exercise-filters:First')).toBe('q=St');
});

it('preserves explicit deep links and same-player history including cleared filters', async () => {
  localStorage.setItem('piano:exercise-filters:First', 'q=older');
  render(view('/browse?q=St', <HistoryBack />));
  await screen.findByText('Study');
  const box = screen.getByRole('searchbox');
  expect(box).toHaveValue('St');
  await act(async () => fireEvent.click(screen.getByText('Clear filters')));
  expect(box).toHaveValue('');
  await act(async () => fireEvent.change(box, { target: { value: 'Stu' } }));
  await act(async () => fireEvent.click(screen.getByText('History back')));
  expect(box).toHaveValue('');
  await act(async () => fireEvent.click(screen.getByText('History back')));
  expect(box).toHaveValue('St');
});

it.each(['dashboard', 'program', 'route'])('isolates pending enrollment and late success on a %s switch', async mode => {
  const old = Promise.withResolvers();
  const current = Promise.withResolvers();
  api.enroll.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  api.program.mockImplementation(async id => ok({ id, title: id, steps: [] }));
  const tree = () => view(mode === 'dashboard' ? '' : '/program/demo', <Link to="/exercises/program/other">Other program</Link>);
  const page = render(tree());
  fireEvent.click(await screen.findByText('Start program'));
  if (mode === 'route') {
    await act(async () => fireEvent.click(screen.getByText('Other program')));
  } else {
    player = 'Second';
    await act(async () => page.rerender(tree()));
  }
  const start = await screen.findByText('Start program');
  expect(start).toBeEnabled();
  fireEvent.click(start);
  expect(start).toBeDisabled();
  api.learning.mockClear();
  api.catalog.mockClear();
  await act(async () => old.resolve(ok({})));
  expect(start).toBeDisabled();
  expect(api.learning).not.toHaveBeenCalled();
  expect(api.catalog).not.toHaveBeenCalled();
  await act(async () => current.resolve(ok({})));
  expect(start).toBeEnabled();
  expect(api.learning).toHaveBeenCalledTimes(1);
});

it('ignores a late leave after switching away and back to the same learner and program', async () => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  api.unenroll.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  api.program.mockResolvedValue(ok({ id: 'old', title: 'Track', steps: [] }));
  const tree = () => view('/program/old');
  const page = render(tree());
  fireEvent.click(await screen.findByText('Leave program'));
  player = 'Second';
  await act(async () => page.rerender(tree()));
  player = 'First';
  await act(async () => page.rerender(tree()));
  const leave = screen.getByText('Leave program');
  expect(leave).toBeEnabled();
  fireEvent.click(leave);
  api.learning.mockClear();
  await act(async () => second.resolve(ok({})));
  expect(leave).toBeEnabled();
  expect(api.learning).toHaveBeenCalledTimes(1);
  await act(async () => first.resolve(ok({})));
  expect(api.learning).toHaveBeenCalledTimes(1);
});
