import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, useLocation } from 'react-router-dom';

let state;
vi.mock("../../hooks/useReviews.js", () => ({ useReviews: () => state }));
vi.mock("../../../../../../frontend/src/modules/Auth/LoginScreen.jsx", () => ({
  default: ({ onLogin }) => <button type="button" onClick={onLogin}>Sign In</button>,
}));
import { ReviewHome } from "./ReviewHome.jsx";

const draft = (over = {}) => ({
  id: 'aaa111', revision: 1, status: 'draft', cursor: 1, question: 'When did the garden do well?',
  period: { start: '2025-06-01', end: '2026-06-01', zone: 'UTC' }, coverage: [], loads: [], materials: [], responses: [], decisions: [],
  followUpState: 'none', noReturn: false, kept: { model: 0, spread: 0 }, ...over,
});
const ROWS = [
  { id: 'aaa111', question: 'When did the garden do well?', status: 'draft', cursor: 2, dueOn: null, completedAt: null, followUpState: 'none', noReturn: false },
  { id: 'bbb222', question: 'What did the winter teach?', status: 'sealed', cursor: 4, dueOn: '2026-07-01', completedAt: null, followUpState: 'due', noReturn: false },
];
const Probe = () => { const location = useLocation(); return <div data-testid="where">{location.pathname + location.search}</div>; };
const show = () => render(<MantineProvider><MemoryRouter initialEntries={['/life/review']}><ReviewHome /><Probe /></MemoryRouter></MantineProvider>);

beforeEach(() => {
  state = {
    status: 'ready', reviews: ROWS, refresh: vi.fn(),
    api: { load: vi.fn(), create: vi.fn(), save: vi.fn(), moments: vi.fn(), seal: vi.fn(), followUp: vi.fn() },
  };
});

describe('ReviewHome', () => {
  it('asks for sign-in when there is no session, and reads again after it', () => {
    state = { ...state, status: 'signin', reviews: [] };
    show();
    expect(screen.getByText(/Sign in to open your reviews/)).toBeInTheDocument();
    expect(screen.queryByText('Start a review')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));
    expect(state.refresh).toHaveBeenCalledTimes(1);
  });

  it('says so when Review is not running on this install', () => {
    state = { ...state, status: 'unavailable', reviews: [] };
    show();
    expect(screen.getByText('Review is not available on this install.')).toBeInTheDocument();
    expect(screen.queryByText('Start a review')).not.toBeInTheDocument();
  });

  it('lists the account\'s reviews with where each stands', () => {
    show();
    expect(screen.getByText('When did the garden do well?')).toBeInTheDocument();
    expect(screen.getByText('Draft, step 2 of 4')).toBeInTheDocument();
    expect(screen.getByText('Sealed. Follow-up is ready')).toBeInTheDocument();
  });

  it('opens a draft at its saved step without changing the address', async () => {
    state.api.load.mockResolvedValueOnce({
      review: draft({ cursor: 3, responses: [{ basis: 'memory', text: 'The tomatoes in August.', recordedAt: 'x' }] }), unavailable: [], notes: null,
    });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Open: When did the garden do well?' }));
    expect(await screen.findByText('Step 3 of 4: Decide')).toBeInTheDocument();
    expect(state.api.load).toHaveBeenCalledWith('aaa111');
    expect(screen.queryByRole('button', { name: 'Back to reviews' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save and close' })).toBeEnabled();
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/life\/review$/);
  });

  it('opens a sealed review read-only', async () => {
    state.api.load.mockResolvedValueOnce({
      review: draft({ id: 'bbb222', status: 'sealed', cursor: 4, question: 'What did the winter teach?', followUp: { dueOn: '2026-07-01' }, followUpState: 'waiting' }),
      unavailable: [], notes: null,
    });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Open: What did the winter teach?' }));
    expect(await screen.findByText('The follow-up opens on 2026-07-01.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
  });

  it('starts a review from a question, two dates and a zone, all chosen by the person', async () => {
    state.api.create.mockResolvedValueOnce({ review: draft({ id: 'ccc333', question: 'What changed at work?' }) });
    show();
    expect(screen.getByLabelText('From')).toHaveValue('');
    expect(screen.getByLabelText('Through')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'What changed at work?' } });
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2025-06-01' } });
    fireEvent.change(screen.getByLabelText('Through'), { target: { value: '2026-05-31' } });
    fireEvent.change(screen.getByLabelText('Time zone'), { target: { value: 'America/Denver' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(state.api.create).toHaveBeenCalledWith('What changed at work?', { start: '2025-06-01', end: '2026-06-01', zone: 'America/Denver' }));
    expect(await screen.findByText('Step 1 of 4: From memory')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/life\/review$/);
  });

  it('fills a calendar year and keeps the question editable', () => {
    show();
    fireEvent.change(screen.getByLabelText('Time zone'), { target: { value: 'UTC' } });
    const year = new Date().getUTCFullYear() - 1;
    fireEvent.click(screen.getByText('Review ' + year));
    fireEvent.click(screen.getByText('Try a question about family'));
    expect(screen.getByText('Try a question about family').closest('button')).toBeDisabled();
    expect(screen.getByLabelText('From')).toHaveValue(year + '-01-01');
    expect(screen.getByLabelText('Through')).toHaveValue(year + '-12-31');
    expect(screen.getByLabelText('Question').value).toContain('family');
    expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled();
  });

  it('says so when the account has reached its limit of reviews, and keeps the form as typed', async () => {
    state.api.create.mockRejectedValueOnce(Object.assign(new Error('review_request_failed'), { kind: 'refused', code: 'review_limit', status: 409 }));
    show();
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'What changed at work?' } });
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2025-06-01' } });
    fireEvent.change(screen.getByLabelText('Through'), { target: { value: '2026-05-31' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This account has 200 reviews, which is the limit. No new review was started.');
    expect(screen.getByLabelText('Question')).toHaveValue('What changed at work?');
  });

  it('returns to the list and reads it again', async () => {
    state.api.load.mockResolvedValueOnce({ review: draft({ status: 'sealed', followUp: { dueOn: '2026-07-01' }, followUpState: 'waiting' }), unavailable: [], notes: null });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Open: When did the garden do well?' }));
    await screen.findByText('The follow-up opens on 2026-07-01.');
    fireEvent.click(screen.getByRole('button', { name: 'Back to reviews' }));
    expect(screen.getByText('Start a review')).toBeInTheDocument();
    expect(state.refresh).toHaveBeenCalledTimes(1);
  });

  it('says a review could not be found without saying whose it is', async () => {
    state.api.load.mockRejectedValueOnce(Object.assign(new Error('review_request_failed'), { kind: 'missing', code: 'not_found', status: 404 }));
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Open: When did the garden do well?' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That review could not be found.');
  });
});

it('opens the requested week from Lately without saving or putting the question in the address', () => {
  const visit = { weekly: true, period: { start: '2026-12-28', end: '2027-01-04' } };
  render(<MantineProvider><MemoryRouter initialEntries={[{ pathname: '/life/review', state: visit }]}>
    <ReviewHome /><Probe />
  </MemoryRouter></MantineProvider>);
  expect(screen.getByLabelText('From')).toHaveValue(visit.period.start);
  expect(screen.getByLabelText('Through')).toHaveValue('2027-01-03');
  expect(screen.getByLabelText('Question').value).toContain('remember');
  expect(state.api.create).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled();
  expect(screen.getByTestId('where')).toHaveTextContent(/^\/life\/review$/);
});

it('keeps the question mounted while only the saved review rows wait', async () => {
  state = { ...state, status: 'loading', reviews: [] };
  const { rerender, container } = show();
  const question = screen.getByLabelText('Question');
  fireEvent.change(question, { target: { value: 'What went well?' } });
  expect(container.querySelector('aside .ds-slot--loading .ds-skeleton')).toBeTruthy();
  expect(container.querySelector('.ds-slot__fallback')).toBeNull();
  expect(screen.queryByText('No reviews yet.')).toBeNull();
  state = { ...state, status: 'ready', reviews: ROWS };
  rerender(<MantineProvider><MemoryRouter initialEntries={['/life/review']}><ReviewHome /><Probe /></MemoryRouter></MantineProvider>);
  expect(screen.getByLabelText('Question')).toBe(question);
  expect(question).toHaveValue('What went well?');
  expect(screen.getByText(ROWS[0].question)).toBeVisible();
});
