import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { ReviewFlow } from "./ReviewFlow.jsx";

const REF = { context: 'lifelog', source: 'calendar', date: '2025-08-10' };
const QUESTION = 'When did the garden do well?';
const MEMORY = { basis: 'memory', text: 'The tomatoes in August.', recordedAt: '2026-06-01T18:00:00.000Z' };
const MOMENT = { ref: REF, label: 'Garden club', shownAt: '2026-06-01T18:00:00.000Z', pickedBy: 'model', kept: 'unset' };
const COVERAGE = [{ source: 'calendar', from: '2025-08-10', to: '2025-08-10' }, { source: 'lastfm' }];
const review = (over = {}) => ({
  id: 'aaa111', revision: 1, status: 'draft', cursor: 1, question: QUESTION,
  period: { start: '2025-06-01', end: '2026-06-01', zone: 'UTC' },
  coverage: [], loads: [], materials: [], responses: [], decisions: [],
  followUpState: 'none', noReturn: false, kept: { model: 0, spread: 0 }, ...over,
});
const failure = (kind, code = null, status = null) => Object.assign(new Error('review_request_failed'), { kind, code, status });

let api; let onSealed; let onClose; let onSignedOut;
beforeEach(() => {
  api = {
    load: vi.fn(), seal: vi.fn(),
    save: vi.fn(async (_id, revision, patch) => ({ review: review({ revision: revision + 1, cursor: patch.cursor }) })),
    moments: vi.fn(),
  };
  onSealed = vi.fn(); onClose = vi.fn(); onSignedOut = vi.fn();
});
const show = (opened) => render(
  <MantineProvider>
    <ReviewFlow api={api} opened={{ unavailable: [], notes: null, ...opened }} onSealed={onSealed} onClose={onClose} onSignedOut={onSignedOut} />
  </MantineProvider>,
);
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));

describe('ReviewFlow', () => {
  it('asks for an answer from memory before anything else and shows no moments', () => {
    show({ review: review() });
    expect(screen.getByText(QUESTION)).toBeInTheDocument();
    expect(screen.getByText('Step 1 of 4: From memory')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    type('Your answer from memory', 'The tomatoes in August.');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
    expect(api.moments).not.toHaveBeenCalled();
  });

  it('saves the memory answer, then loads moments and shows what each source could read', async () => {
    api.save.mockResolvedValueOnce({ review: review({ revision: 2, cursor: 2, responses: [MEMORY] }) });
    api.moments.mockResolvedValueOnce({
      review: review({ revision: 3, cursor: 2, responses: [MEMORY], materials: [MOMENT], coverage: COVERAGE, loads: [{ at: 'x', ranking: 'fallback' }] }),
      shown: 1, ranking: 'fallback', notes: { offered: false, reason: 'not_owner' },
    });
    show({ review: review() });
    type('Your answer from memory', 'The tomatoes in August.');
    press('Continue');
    expect(await screen.findByText('Step 2 of 4: With evidence')).toBeInTheDocument();
    expect(api.save).toHaveBeenCalledWith('aaa111', 1, expect.objectContaining({ cursor: 2, memory: ['The tomatoes in August.'] }));
    expect(api.moments).toHaveBeenCalledWith('aaa111', 2);
    expect(screen.getByText('Garden club')).toBeInTheDocument();
    expect(screen.getByText('calendar: 2025-08-10')).toBeInTheDocument();
    expect(screen.getByText('lastfm: not available for this period')).toBeInTheDocument();
    expect(screen.getByText(/this account is not the Notes owner/)).toBeInTheDocument();
    // A fallback ranking is not an error on screen.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('goes on when no source has anything for the period', async () => {
    api.save.mockResolvedValueOnce({ review: review({ revision: 2, cursor: 2, responses: [MEMORY] }) });
    api.moments.mockResolvedValueOnce({
      review: review({ revision: 3, cursor: 2, responses: [MEMORY], coverage: [{ source: 'calendar' }, { source: 'lastfm' }], loads: [{ at: 'x', ranking: 'fallback' }] }),
      shown: 0, ranking: 'fallback', notes: { offered: false, reason: 'not_configured' },
    });
    show({ review: review() });
    type('Your answer from memory', 'The tomatoes in August.');
    press('Continue');
    expect(await screen.findByText('calendar: not available for this period')).toBeInTheDocument();
    expect(screen.getByText('No moments could be shown for this period.')).toBeInTheDocument();
    press('Continue');
    expect(await screen.findByText('Step 3 of 4: Decide')).toBeInTheDocument();
  });

  it('does not ask for moments again when an earlier load showed none', async () => {
    const empty = { responses: [MEMORY], coverage: [{ source: 'calendar' }], loads: [{ at: 'x', ranking: 'fallback' }] };
    api.save.mockResolvedValueOnce({ review: review({ revision: 5, cursor: 2, ...empty }) });
    show({ review: review({ revision: 4, cursor: 3, ...empty }) });
    press('Back');
    expect(await screen.findByText('No moments could be shown for this period.')).toBeInTheDocument();
    expect(api.moments).not.toHaveBeenCalled();
  });

  it('says so when moments could not be loaded, and keeps the saved answer', async () => {
    api.save.mockResolvedValueOnce({ review: review({ revision: 2, cursor: 2, responses: [MEMORY] }) });
    api.moments.mockRejectedValueOnce(failure('failed', null, 502));
    show({ review: review() });
    type('Your answer from memory', 'The tomatoes in August.');
    press('Continue');
    expect(await screen.findByRole('alert')).toHaveTextContent('Moments could not be loaded');
    expect(screen.getByDisplayValue('The tomatoes in August.')).toBeInTheDocument();
    // The answer was saved, so the retry sends the new revision.
    api.moments.mockResolvedValueOnce({ review: review({ revision: 3, cursor: 2, responses: [MEMORY], materials: [MOMENT] }), shown: 1, ranking: 'model', notes: { offered: true } });
    press('Continue');
    expect(await screen.findByText('Garden club')).toBeInTheDocument();
    expect(api.save).toHaveBeenLastCalledWith('aaa111', 2, expect.objectContaining({ cursor: 2 }));
  });

  it('resumes at the saved step with the saved text', () => {
    show({ review: review({ cursor: 3, responses: [MEMORY], materials: [MOMENT], decisions: [{ kind: 'release', text: 'Stop growing squash.', recordedAt: 'x' }] }) });
    expect(screen.getByText('Step 3 of 4: Decide')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Stop growing squash.')).toBeInTheDocument();
  });

  it('saves keep, a correction, what mattered and a missing moment when the step changes', async () => {
    show({ review: review({ revision: 4, cursor: 2, responses: [MEMORY], materials: [MOMENT], coverage: COVERAGE }) });
    press('Keep: Garden club');
    type('Correction for Garden club', 'It was the Saturday meeting.');
    type('What mattered', 'The club mattered more than the harvest.');
    press('Add a missing moment');
    type('Missing moment 1', 'The day the fence went up.');
    type('About when 1', 'early May');
    press('Continue');
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
    const [id, revision, patch] = api.save.mock.calls[0];
    expect([id, revision, patch.cursor]).toEqual(['aaa111', 4, 3]);
    expect(patch.materials).toEqual([{ ref: REF, kept: 'yes', correction: 'It was the Saturday meeting.' }]);
    expect(patch.evidence).toEqual([{ text: 'The club mattered more than the harvest.' }]);
    expect(patch.added).toEqual([{ text: 'The day the fence went up.', occurredOn: 'early May' }]);
  });

  it('shows the memory answer read-only once moments have been shown and stops sending it', async () => {
    api.save.mockResolvedValueOnce({ review: review({ revision: 5, cursor: 1, responses: [MEMORY], materials: [MOMENT] }) });
    show({ review: review({ revision: 4, cursor: 2, responses: [MEMORY], materials: [MOMENT] }) });
    press('Back');
    await screen.findByText('Step 1 of 4: From memory');
    expect(screen.getByLabelText('Your answer from memory')).toHaveAttribute('readonly');
    expect(api.save.mock.calls[0][2]).not.toHaveProperty('memory');
  });

  it('marks a moment whose source is gone', () => {
    show({ review: review({ cursor: 2, responses: [MEMORY], materials: [MOMENT] }), unavailable: [0] });
    expect(screen.getByText(/source no longer available/i)).toBeInTheDocument();
    expect(screen.getByText('Garden club')).toBeInTheDocument();
  });

  it('asks for more moments on request', async () => {
    api.save.mockResolvedValueOnce({ review: review({ revision: 5, cursor: 2, responses: [MEMORY], materials: [MOMENT] }) });
    api.moments.mockResolvedValueOnce({
      review: review({ revision: 6, cursor: 2, responses: [MEMORY], materials: [MOMENT, { ...MOMENT, ref: { ...REF, date: '2025-09-01' }, label: 'Seed swap', pickedBy: 'spread' }] }),
      shown: 1, ranking: 'model', notes: { offered: true },
    });
    show({ review: review({ revision: 4, cursor: 2, responses: [MEMORY], materials: [MOMENT] }) });
    press('Show more moments');
    expect(await screen.findByText('Seed swap')).toBeInTheDocument();
    expect(api.moments).toHaveBeenCalledWith('aaa111', 5);
  });

  it('says so when the review has reached its limit of moment loads, and keeps the moments shown', async () => {
    api.save.mockResolvedValueOnce({ review: review({ revision: 5, cursor: 2, responses: [MEMORY], materials: [MOMENT] }) });
    api.moments.mockRejectedValueOnce(failure('refused', 'load_limit', 409));
    show({ review: review({ revision: 4, cursor: 2, responses: [MEMORY], materials: [MOMENT] }) });
    press('Show more moments');
    expect(await screen.findByRole('alert')).toHaveTextContent('This review has loaded moments 20 times, which is the limit. The moments already shown are still here.');
    expect(screen.getByText('Garden club')).toBeInTheDocument();
  });

  it('reloads when another device saved first', async () => {
    api.save.mockRejectedValueOnce(failure('stale', 'stale_revision', 409));
    api.load.mockResolvedValueOnce({
      review: review({ revision: 9, cursor: 4, responses: [MEMORY], materials: [MOMENT], letter: { text: 'Written on the other device.', writtenAt: 'x' } }),
      unavailable: [], notes: null,
    });
    show({ review: review({ revision: 4, cursor: 3, responses: [MEMORY], materials: [MOMENT] }) });
    press('Continue');
    expect(await screen.findByText('Step 4 of 4: Letter')).toBeInTheDocument();
    expect(api.load).toHaveBeenCalledWith('aaa111');
    expect(screen.getByDisplayValue('Written on the other device.')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('changed on another device');
  });

  it('warns before reloading with unsaved edits and clears the warning on save', async () => {
    show({ review: review() });
    const canLeave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(canLeave()).toBe(true);
    type('Your answer from memory', 'A summer evening.');
    expect(canLeave()).toBe(false);
    press('Save and close');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(canLeave()).toBe(true);
  });

  it('keeps the text on screen when a save fails', async () => {
    api.save.mockRejectedValueOnce(failure('failed', 'save_failed', 500));
    show({ review: review({ revision: 4, cursor: 4, responses: [MEMORY] }) });
    type('Letter (optional)', 'Dear me in a month.');
    press('Save and close');
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save');
    expect(screen.getByDisplayValue('Dear me in a month.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('hands over to sign-in when the session has ended', async () => {
    api.save.mockRejectedValueOnce(failure('signin', 'login_required', 401));
    show({ review: review({ revision: 4, cursor: 4, responses: [MEMORY] }) });
    press('Save and close');
    await waitFor(() => expect(onSignedOut).toHaveBeenCalledTimes(1));
  });

  it('seals with zero kept moments and zero decisions', async () => {
    const sealed = review({ revision: 6, status: 'sealed', cursor: 4, responses: [MEMORY], followUp: { dueOn: '2026-07-01' }, followUpState: 'waiting' });
    api.save.mockResolvedValueOnce({ review: review({ revision: 5, cursor: 4, responses: [MEMORY] }) });
    api.seal.mockResolvedValueOnce({ review: sealed });
    show({ review: review({ revision: 4, cursor: 4, responses: [MEMORY] }) });
    press('Seal review');
    await waitFor(() => expect(onSealed).toHaveBeenCalledWith(sealed));
    expect(api.save.mock.calls[0][2]).toMatchObject({ cursor: 4, decisions: [], letter: null });
    expect(api.seal).toHaveBeenCalledWith('aaa111', 5);
  });
});
