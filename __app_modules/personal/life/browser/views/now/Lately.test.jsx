import { beforeEach, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useApiResource } from '@/lib/hooks/useApiResource.js';
import { LifeFeatures } from '../../hooks/useLifeFeatures.js';
import { useLogActivity } from '../log/shared/useLogActivity.js';
import { ReviewHome } from '../review/ReviewHome.jsx';
import { Lately } from './Lately.jsx';

vi.mock('@/lib/auth.js', async original => ({ ...await original(), getUser: () => ({ sub: 'amy' }) }));
vi.mock('@/lib/hooks/useApiResource.js', async original => ({ ...await original(), useApiResource: vi.fn() }));
vi.mock('../../hooks/useLifeUser.js', () => ({ useLifeUsername: () => 'amy' }));
vi.mock('../../hooks/useReviews.js', () => ({ useReviews: () => ({ status: 'ready', reviews: [] }) }));
vi.mock('../log/shared/useLogActivity.js', () => ({ useLogActivity: vi.fn() }));
vi.mock('../plan/GoalTracking.jsx', () => ({ useGoalDay: () => '2024-03-02' }));
vi.mock('./ReviewDueCard.jsx', () => ({ ReviewDueCard: () => <section aria-label="Review follow-up"/> }));

function Location() {
  const { pathname, state } = useLocation();
  const navigate = useNavigate();
  return <>
    <div data-testid="path">{pathname}</div>
    <div data-testid="state">{JSON.stringify(state)}</div>
    <button onClick={() => navigate(-1)}>Go back</button>
  </>;
}

function open(features = ['timeline', 'review', 'photos'], state = null, section) {
  const pathname = section ? '/life/lately/' + section : '/life/lately';
  render(<MantineProvider>
    <LifeFeatures.Provider value={{ enabled: id => features.includes(id), modules: [] }}>
      <MemoryRouter initialEntries={[{ pathname, state }]}>
        <Routes>
          <Route path="/life/lately/*" element={<Lately section={section} />} />
          <Route path="/life/review" element={<ReviewHome />} />
          <Route path="*" element={null} />
        </Routes>
        <Location />
      </MemoryRouter>
    </LifeFeatures.Provider>
  </MantineProvider>);
}

const click = name => fireEvent.click(screen.getByRole('button', { name }));
const follow = name => fireEvent.click(screen.getByRole('link', { name }));
const chooseMonth = () => fireEvent.change(screen.getByLabelText('Look back'), { target: { value: '30' } });

beforeEach(() => {
  vi.clearAllMocks();
  useApiResource.mockReturnValue({ data: { items: [] } });
  useLogActivity.mockImplementation(({ end }) => ({ hasResult: true, days: { [end]: { sources: { fitness: {} } } } }));
});

it('holds each timeline date and the preview strip while keeping date controls usable', () => {
  useLogActivity.mockReturnValue({ days: {}, hasResult: false, loading: true });
  useApiResource.mockReturnValue({ data: null, loading: true });
  open();
  const rows = () => document.querySelectorAll('.ds-slot--loading .life-day-link');
  expect(rows()).toHaveLength(7);
  expect(document.querySelectorAll('.ds-slot--loading .life-negative-strip > *')).toHaveLength(4);
  chooseMonth();
  expect(rows()).toHaveLength(30);
  expect(screen.getByRole('link', { name: 'Library' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Browse timeline' })).toBeVisible();
});

it('keeps the last valid days during refresh and the last photos after a refresh failure', () => {
  useLogActivity.mockReturnValue({ days: { '2024-03-02': { sources: { fitness: {} } } }, hasResult: true, loading: true });
  const reload = vi.fn();
  useApiResource.mockReturnValue({ data: { items: [{ id: 'immich:photo', title: 'Recent' }] }, error: new Error('offline'), reload });
  open();
  expect(screen.getByRole('link', { name: /Fitness/ })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Photos Recent' })).toBeVisible();
  expect(document.querySelector('.ds-slot--loading')).toBeNull();
  click('Retry');
  expect(reload).toHaveBeenCalledOnce();
});

it('keeps the days route when paging and reads only the selected timeline window', () => {
  open(undefined, { lately: { owner: 'amy', days: 30, end: '2024-02-01' } }, 'days');
  expect(screen.getByRole('heading', { level: 2, name: 'Recent days' })).toBeVisible();
  expect(useLogActivity).toHaveBeenLastCalledWith({ start: '2024-01-03', end: '2024-02-01' });
  click('Next 30 days');
  expect(screen.getByTestId('path')).toHaveTextContent('/life/lately/days');
  expect(useLogActivity).toHaveBeenLastCalledWith({ start: '2024-02-02', end: '2024-03-02' });
  expect(useApiResource).not.toHaveBeenCalled();
  expect(screen.queryByRole('region', { name: 'Review follow-up' })).toBeNull();
});

it('shows more than the overview strip on the photos page and opens the selected date', () => {
  const items = Array.from({ length: 5 }, (_, index) => ({
    id: 'immich:photo' + index, metadata: { capturedAt: '2024-02-' + (20 + index) },
  }));
  useApiResource.mockReturnValue({ data: { items: [...items, { id: 'immich:private', metadata: { isHidden: true } }] } });
  open(undefined, null, 'photos');
  chooseMonth();
  expect(screen.getByRole('heading', { level: 2, name: 'Recent photos' })).toBeVisible();
  expect(screen.getByTestId('path')).toHaveTextContent('/life/lately/photos');
  expect(useApiResource).toHaveBeenLastCalledWith(expect.stringContaining('time=2024-02-02..2024-03-03'), expect.anything());
  expect(useLogActivity).not.toHaveBeenCalled();
  expect(screen.queryByRole('region', { name: 'Review follow-up' })).toBeNull();
  const photos = screen.getAllByRole('link', { name: /Photos / });
  expect(photos).toHaveLength(5);
  fireEvent.click(photos[4]);
  expect(screen.getByTestId('path')).toHaveTextContent('/life/log/photos');
  expect(JSON.parse(screen.getByTestId('state').textContent)).toEqual({ date: '2024-02-24' });
});

it('starts a reflection on the chosen dates without fetching days or photos', () => {
  open(undefined, null, 'reflections');
  click('Previous week');
  expect(screen.getByTestId('path')).toHaveTextContent('/life/lately/reflections');
  expect(screen.getByRole('heading', { level: 2, name: 'Reflections' })).toBeVisible();
  expect(screen.getByRole('region', { name: 'Review follow-up' })).toBeVisible();
  expect(useLogActivity).not.toHaveBeenCalled();
  expect(useApiResource).not.toHaveBeenCalled();
  follow(/What do I want to remember/);
  expect(screen.getByLabelText('From')).toHaveValue('2024-02-18');
  expect(screen.getByLabelText('Through')).toHaveValue('2024-02-24');
  expect(screen.getByLabelText('Question').value).toContain('these 7 days');
});

it('pages from a rolling week across leap day and keeps Lately and its dates on Back', () => {
  open();
  expect(useLogActivity).toHaveBeenLastCalledWith({ start: '2024-02-25', end: '2024-03-02' });
  expect(screen.getByRole('button', { name: 'Next week' })).toBeDisabled();
  click('Previous week');
  expect(screen.getByTestId('path')).toHaveTextContent('/life/lately');
  expect(useLogActivity).toHaveBeenLastCalledWith({ start: '2024-02-18', end: '2024-02-24' });
  follow(/Fitness/);
  expect(screen.getByTestId('path')).toHaveTextContent('/life/log/2024-02-24');
  click('Go back');
  expect(useLogActivity).toHaveBeenLastCalledWith({ start: '2024-02-18', end: '2024-02-24' });
  chooseMonth();
  expect(useLogActivity).toHaveBeenLastCalledWith({ start: '2024-01-26', end: '2024-02-24' });
  click('Next 30 days');
  expect(useLogActivity).toHaveBeenLastCalledWith({ start: '2024-02-02', end: '2024-03-02' });
  expect(screen.getByRole('button', { name: 'Next 30 days' })).toBeDisabled();
});

it('uses the same 30 days in Lifelog, photo search, and an editable reflection', () => {
  open();
  chooseMonth();
  click('Previous 30 days');
  expect(useLogActivity).toHaveBeenLastCalledWith({ start: '2024-01-03', end: '2024-02-01' });
  expect(useApiResource).toHaveBeenLastCalledWith(expect.stringContaining('time=2024-01-03..2024-02-02'), expect.anything());
  follow('Browse timeline');
  expect(JSON.parse(screen.getByTestId('state').textContent).logView)
    .toEqual({ owner: 'amy', date: '2024-02-01', scope: 'month' });
  click('Go back');
  follow(/Reflect on/);
  expect(screen.getByLabelText('From')).toHaveValue('2024-01-03');
  expect(screen.getByLabelText('Through')).toHaveValue('2024-02-01');
  expect(screen.getByLabelText('Question').value).toContain('30 days');
  expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled();
});

it('ignores other members’ windows and leaves disabled feeds idle', () => {
  open(['review'], { lately: { owner: 'bob', days: 30, end: '2022-07-31' } });
  expect(screen.getByLabelText('Look back')).toHaveValue('7');
  click('Previous week');
  click('Latest');
  follow('Reflect on this week');
  expect(screen.getByLabelText('From')).toHaveValue('2024-02-25');
  expect(screen.getByLabelText('Through')).toHaveValue('2024-03-02');
  expect(useLogActivity).not.toHaveBeenCalled();
  expect(useApiResource).not.toHaveBeenCalled();
});

it('keeps the library reachable when a photos-only period is empty', () => {
  open(['photos']);
  expect(screen.getByText('No photos for these dates.')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Library' })).toHaveAttribute('href', '/life/log/photos');
  expect(useLogActivity).not.toHaveBeenCalled();
  expect(screen.queryByRole('link', { name: /Reflect on/ })).toBeNull();
});
