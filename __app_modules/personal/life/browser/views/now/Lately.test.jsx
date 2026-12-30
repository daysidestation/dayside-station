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
vi.mock('./ReviewDueCard.jsx', () => ({ ReviewDueCard: () => null }));

function Location() {
  const { pathname, state } = useLocation();
  const navigate = useNavigate();
  return <>
    <div data-testid="path">{pathname}</div>
    <div data-testid="state">{JSON.stringify(state)}</div>
    <button onClick={() => navigate(-1)}>Go back</button>
  </>;
}

function open(features = ['timeline', 'review', 'photos'], state = null) {
  render(<MantineProvider>
    <LifeFeatures.Provider value={{ enabled: id => features.includes(id), modules: [] }}>
      <MemoryRouter initialEntries={[{ pathname: '/life/lately', state }]}>
        <Routes>
          <Route path="/life/lately" element={<Lately />} />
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
  useLogActivity.mockImplementation(({ end }) => ({ days: { [end]: { sources: { fitness: {} } } } }));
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
