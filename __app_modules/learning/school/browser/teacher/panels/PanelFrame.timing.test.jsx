import { StrictMode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import PanelFrame from './PanelFrame.jsx';
import ActiveOverrides from './ActiveOverrides.jsx';
import FlashcardReviewsPanel from './FlashcardReviewsPanel.jsx';
import { schoolApi } from '../../schoolApi.js';

const events = vi.hoisted(() => []);
vi.mock('#frontend/lib/ui/createAppLogger.js', async importOriginal => {
  const original = await importOriginal();
  return { ...original, createAppLogger(app) {
    const log = original.createAppLogger(app);
    return { ...log, info(event, data) {
      if (event === 'ui.loading.complete') events.push(data);
      log.info(event, data);
    } };
  } };
});
const bus = vi.hoisted(() => ({}));
vi.mock('../../runtime/useSchoolInvalidation.js', () => ({
  useSchoolInvalidation: ({ refresh }) => { bus.refresh = refresh; },
}));
vi.mock('../../schoolApi.js', () => ({ schoolApi: {
  flashcardTeacherReport: vi.fn(), passOverrides: vi.fn(), attestations: vi.fn(),
  programDayBypasses: vi.fn(), curriculumUnits: vi.fn(),
} }));
vi.mock('../TeacherProfileContext.jsx', () => ({
  useTeacherProfileOptional: () => ({ currentTeacher: { id: 'private-actor' } }),
}));
const ok = data => ({ ok: true, data });
const failure = { ok: false, status: 503 };
const outcomes = () => events.map(({ waitType, outcome }) => [waitType, outcome]);
beforeEach(() => {
  events.length = 0;
  vi.resetAllMocks();
});

it('waits for the last override source, exposes failure, and settles retry exactly once', async () => {
  const slow = Promise.withResolvers();
  schoolApi.passOverrides.mockResolvedValue(ok({ overrides: { lesson: 60 } }));
  schoolApi.curriculumUnits.mockResolvedValue(ok({ units: [] }));
  schoolApi.attestations.mockResolvedValue(ok({ entries: [] }));
  schoolApi.programDayBypasses.mockReturnValueOnce(slow.promise).mockResolvedValue(ok({ active: [] }));
  await act(async () => { render(<ActiveOverrides />); });
  expect(screen.getByRole('status')).toBeVisible();
  expect(events).toEqual([]);
  await act(async () => slow.resolve(failure));
  expect(screen.getByRole('alert')).toBeVisible();
  expect(outcomes()).toEqual([['api', 'failed']]);
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('bar 60%');
  expect(events).toMatchObject(['failed', 'loaded'].map(outcome => ({
    componentId: 'ActiveOverrides', regionId: 'Active-overrides', outcome, missing: false,
  })));
});

it('reports a successful override read before teardown', async () => {
  schoolApi.passOverrides.mockResolvedValue(ok({ overrides: { lesson: 60 } }));
  schoolApi.curriculumUnits.mockResolvedValue(ok({ units: [] }));
  schoolApi.attestations.mockResolvedValue(ok({ entries: [] }));
  schoolApi.programDayBypasses.mockResolvedValue({ ok: false, status: 404 });
  await act(async () => { render(<ActiveOverrides />); });
  expect(screen.getByText('bar 60%')).toBeVisible();
  expect(events).toMatchObject([{ componentId: 'ActiveOverrides', outcome: 'loaded', visibleMs: 0 }]);
});

it('counts suppressed empty, late learner replacement, and stale history refresh separately', async () => {
  const late = Promise.withResolvers();
  const refresh = Promise.withResolvers();
  const api = schoolApi.flashcardTeacherReport;
  api.mockResolvedValueOnce(ok({ decks: [] })).mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(ok({ decks: [{ id: 'known', sessions: [] }] }))
    .mockReturnValueOnce(refresh.promise).mockResolvedValueOnce(ok({ decks: [] }));
  const view = render(<FlashcardReviewsPanel learnerId="private-first" />);
  await act(async () => {});
  expect(view.container).toBeEmptyDOMElement();
  expect(outcomes()).toEqual([['api', 'empty']]);
  view.rerender(<FlashcardReviewsPanel learnerId="private-old" />);
  const current = <FlashcardReviewsPanel learnerId="private-current" enrolledDeckIds={['known']} />;
  await act(async () => view.rerender(current));
  await act(async () => late.resolve(failure));
  expect(screen.getByText('known')).toBeVisible();
  act(() => bus.refresh());
  expect(screen.getByText('known')).toBeVisible();
  await act(async () => refresh.resolve(failure));
  expect(screen.getByText('known')).toBeVisible();
  act(() => bus.refresh());
  expect(await screen.findByText('No flashcard reviews yet.')).toBeVisible();
  expect(outcomes()).toEqual([['api', 'empty'], ['api', 'cancelled'], ['api', 'loaded'],
    ['refresh', 'failed'], ['refresh', 'empty']]);
  expect(JSON.stringify(events)).not.toContain('private');
});

const panel = (state, props) => <PanelFrame componentId="RecordsTab" regionId="Recorded-work"
  title="private title" state={state} {...props}>known</PanelFrame>;
it('isolates parallel copies, suppressed unavailable and true cancellation in Strict Mode', async () => {
  const frames = (first, second) => <StrictMode>
    {panel(first, { suppressUnavailable: true })}
    {panel(second)}
    {panel('loading', { regionId: 'Tutor-insights' })}
  </StrictMode>;
  const view = render(frames('loading', 'loading'));
  await act(async () => view.rerender(frames('unavailable', 'ok')));
  expect(screen.queryByText(/Not available/)).toBeNull();
  expect(screen.getByText('known')).toBeVisible();
  expect(outcomes()).toEqual([['api', 'empty'], ['api', 'loaded']]);
  view.unmount();
  await Promise.resolve();
  expect(events).toMatchObject([
    { regionId: 'Recorded-work', visibleMs: 0 }, { regionId: 'Recorded-work', visibleMs: 0 },
    { regionId: 'Tutor-insights', outcome: 'cancelled' },
  ]);
  expect(new Set(events.map(event => event.waitId)).size).toBe(3);
  expect(JSON.stringify(events)).not.toContain('private');
});

it('leaves static, unkeyed and disabled frames silent', async () => {
  const view = render(panel('ok'));
  view.rerender(panel('error'));
  view.rerender(panel('loading', { componentId: undefined }));
  view.rerender(panel('loading', { regionId: undefined }));
  view.rerender(panel('ok'));
  await Promise.resolve();
  expect(events).toEqual([]);
});

it('keeps counting an already visible shape when another read takes over', async () => {
  let t = 0;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => t);
  try {
    const previous = { retry() {} };
    const current = { retry() {} };
    const view = render(panel('loading', { resource: previous }));
    t = 140;
    const start = new Event('animationstart', { bubbles: true });
    Object.defineProperty(start, 'animationName', { value: 'ds-slot-appear' });
    fireEvent(view.container.querySelector('.ds-slot__body'), start);
    t = 200;
    await act(async () => view.rerender(panel('loading', { resource: current })));
    t = 300;
    await act(async () => view.rerender(panel('ok', { resource: current })));
    expect(events).toMatchObject([
      { outcome: 'cancelled', elapsedMs: 200, visibleMs: 60 },
      { outcome: 'loaded', elapsedMs: 100, visibleMs: 100 },
    ]);
  } finally {
    now.mockRestore();
  }
});
