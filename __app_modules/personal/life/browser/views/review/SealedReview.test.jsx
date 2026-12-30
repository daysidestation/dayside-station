import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { SealedReview } from "./SealedReview.jsx";

const REF = { context: 'lifelog', source: 'calendar', date: '2025-08-10' };
const NOTE_REF = { context: 'notes', date: '2025-07-04', key: 'n1' };
const sealed = (over = {}) => ({
  id: 'aaa111', revision: 6, status: 'sealed', cursor: 4, question: 'When did the garden do well?',
  period: { start: '2025-06-01', end: '2026-06-01', zone: 'UTC' }, sealedAt: '2026-06-01T18:00:00.000Z',
  coverage: [{ source: 'calendar', from: '2025-08-10', to: '2025-08-10' }, { source: 'lastfm' }],
  loads: [{ at: 'x', ranking: 'model', model: 'ranker-1' }],
  materials: [
    { ref: REF, label: 'Garden club', shownAt: 'x', pickedBy: 'model', kept: 'yes', correction: 'It was the Saturday meeting.' },
    { ref: NOTE_REF, label: 'What the garden taught me', shownAt: 'x', pickedBy: 'spread', kept: 'no' },
  ],
  responses: [
    { basis: 'memory', text: 'The tomatoes in August.', recordedAt: 'x' },
    { basis: 'evidence', text: 'The club mattered more than the harvest.', recordedAt: 'x' },
    { basis: 'added', text: 'The day the fence went up.', recordedAt: 'x', occurredOn: 'early May' },
  ],
  decisions: [{ kind: 'release', text: 'Stop growing squash.', recordedAt: 'x' }],
  letter: { text: 'Dear me in a month.', writtenAt: 'x' },
  followUp: { dueOn: '2026-07-01' }, followUpState: 'waiting', noReturn: false, kept: { model: 1, spread: 0 },
  ...over,
});
const failure = (kind, code = null, status = null) => Object.assign(new Error('review_request_failed'), { kind, code, status });

let api; let onSignedOut;
beforeEach(() => { api = { followUp: vi.fn(), load: vi.fn() }; onSignedOut = vi.fn(); });
const show = (review, unavailable = []) => render(
  <MantineProvider><SealedReview api={api} opened={{ review, unavailable, notes: null }} onSignedOut={onSignedOut} /></MantineProvider>,
);
const ANSWERS = { saw: 'The club, not the crop.', affectedDay: 'I went on a Saturday.', worthIt: 'yes' };
const fill = () => {
  fireEvent.change(screen.getByLabelText('What did the evidence help you see that memory did not?'), { target: { value: ANSWERS.saw } });
  fireEvent.change(screen.getByLabelText('Did it affect an ordinary day?'), { target: { value: ANSWERS.affectedDay } });
  fireEvent.click(screen.getByLabelText('Yes'));
};

describe('SealedReview', () => {
  it('shows the whole review read-only while the follow-up is not due', () => {
    show(sealed());
    for (const text of [
      'When did the garden do well?', 'The tomatoes in August.', 'Garden club', 'Kept', 'Correction: It was the Saturday meeting.',
      'What the garden taught me', 'Dropped', 'The club mattered more than the harvest.', 'The day the fence went up. (early May)',
      'Release: Stop growing squash.', 'Dear me in a month.', 'lastfm: not available for this period',
      'The follow-up opens on 2026-07-01.',
    ]) expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Save follow-up' })).not.toBeInTheDocument();
  });

  it('shows the label and says so when a source is gone, with the responses intact', () => {
    show(sealed(), [1]);
    expect(screen.getByText('What the garden taught me')).toBeInTheDocument();
    expect(screen.getAllByText(/source no longer available/i)).toHaveLength(1);
    expect(screen.getByText('The club mattered more than the harvest.')).toBeInTheDocument();
  });

  it('asks the three follow-up questions when the follow-up is due and saves them together', async () => {
    const done = sealed({ revision: 7, followUpState: 'complete', followUp: { dueOn: '2026-07-01', ...ANSWERS, completedAt: '2026-07-02T10:00:00.000Z' } });
    api.followUp.mockResolvedValueOnce({ review: done });
    show(sealed({ followUpState: 'due' }));
    expect(screen.getByText('Was the benefit worth the effort?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save follow-up' })).toBeDisabled();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Save follow-up' }));
    await waitFor(() => expect(api.followUp).toHaveBeenCalledWith('aaa111', 6, ANSWERS));
    // Wait for the saved answer, since the outgoing textarea also has this text.
    expect(await screen.findByText(ANSWERS.saw, { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save follow-up' })).not.toBeInTheDocument();
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
  });

  it('records a specific discovery only when the author says so', async () => {
    const answers = { ...ANSWERS, specific: true };
    api.followUp.mockResolvedValueOnce({ review: sealed({ followUpState: 'complete', followUp: answers }) });
    show(sealed({ followUpState: 'due' }));
    fill();
    fireEvent.click(screen.getByLabelText('I can name a specific insight'));
    fireEvent.click(screen.getByRole('button', { name: 'Save follow-up' }));
    expect(await screen.findByText(/The pilot passed/)).toBeInTheDocument();
    expect(api.followUp).toHaveBeenCalledWith('aaa111', 6, answers);
  });

  it('keeps the answers on screen when the save fails', async () => {
    api.followUp.mockRejectedValueOnce(failure('failed'));
    show(sealed({ followUpState: 'due' }));
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Save follow-up' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save');
    expect(screen.getByDisplayValue('The club, not the crop.')).toBeInTheDocument();
  });

  it('says the follow-up is not open yet when the server refuses it as not due, and takes the form away', async () => {
    api.followUp.mockRejectedValueOnce(failure('refused', 'not_due', 409));
    api.load.mockResolvedValueOnce({ review: sealed({ followUpState: 'waiting' }), unavailable: [], notes: null });
    show(sealed({ followUpState: 'due' }));
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Save follow-up' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This follow-up is not open yet. Nothing was saved.');
    expect(screen.getByText('The follow-up opens on 2026-07-01.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save follow-up' })).not.toBeInTheDocument();
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
  });

  it('shows no form for any state but due', () => {
    for (const followUpState of ['waiting', 'none', 'complete']) {
      const { unmount } = show(sealed({ followUpState }));
      expect(screen.queryByRole('button', { name: 'Save follow-up' })).not.toBeInTheDocument();
      unmount();
    }
  });

  it('saves a follow-up whose two text answers are empty, which the server accepts', async () => {
    api.followUp.mockResolvedValueOnce({ review: sealed({ revision: 7, followUpState: 'complete', followUp: { dueOn: '2026-07-01', saw: '', affectedDay: '', worthIt: 'no', completedAt: 'x' } }) });
    show(sealed({ followUpState: 'due' }));
    fireEvent.click(screen.getByLabelText('No'));
    fireEvent.click(screen.getByRole('button', { name: 'Save follow-up' }));
    await waitFor(() => expect(api.followUp).toHaveBeenCalledWith('aaa111', 6, { saw: '', affectedDay: '', worthIt: 'no' }));
    expect(await screen.findAllByText('No answer.')).toHaveLength(2);
  });

  it('shows the saved answers once the follow-up is complete', () => {
    show(sealed({ followUpState: 'complete', followUp: { dueOn: '2026-07-01', ...ANSWERS, worthItNote: 'Barely an hour.', completedAt: 'x' } }));
    expect(screen.getByText('I went on a Saturday.')).toBeInTheDocument();
    expect(screen.getByText('Yes. Barely an hour.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save follow-up' })).not.toBeInTheDocument();
  });

  it('stays answerable more than 30 days past due and says it is late', () => {
    show(sealed({ followUpState: 'due', noReturn: true }));
    expect(screen.getByText(/more than 30 days past/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save follow-up' })).toBeInTheDocument();
  });

  it('hands over to sign-in when the session has ended', async () => {
    api.followUp.mockRejectedValueOnce(failure('signin'));
    show(sealed({ followUpState: 'due' }));
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Save follow-up' }));
    await waitFor(() => expect(onSignedOut).toHaveBeenCalledTimes(1));
  });
});
