import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import LifeApp from './LifeApp.jsx';

vi.mock('../../../../frontend/src/lib/api.mjs', async importOriginal => ({
  ...await importOriginal(), DaysideAPI: vi.fn(),
}));
vi.mock('./hooks/useAppNotifications.js', () => ({ useAppNotifications: () => {} }));
afterEach(() => { localStorage.clear(); DaysideAPI.mockReset(); });

it.each([null, { username: 'member', displayName: 'Member' }])(
  'opens private reviews independently of the household selection %j', async (member) => {
    DaysideAPI.mockImplementation(async (path) => {
      if (path === 'api/v1/life/users') return { users: member ? [member] : [] };
      if (path.startsWith('api/v1/life/user')) return member;
      if (path === 'api/v1/life/reviews') return { reviews: [] };
      return {};
    });
    render(<MemoryRouter initialEntries={['/life/review']}><Routes>
      <Route path="/life/*" element={<LifeApp />} />
    </Routes></MemoryRouter>);
    expect(await screen.findByText('Start a review')).toBeInTheDocument();
    const reviewPaths = DaysideAPI.mock.calls.map(([path]) => path).filter((path) => path.includes('reviews'));
    expect(reviewPaths).toEqual(['api/v1/life/reviews']);
});
