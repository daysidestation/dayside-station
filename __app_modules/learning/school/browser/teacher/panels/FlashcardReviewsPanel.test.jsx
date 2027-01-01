import { act, render, waitFor, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import FlashcardReviewsPanel, { faceLabel } from "./FlashcardReviewsPanel.jsx";

const api = vi.hoisted(() => ({ flashcardTeacherReport: vi.fn() }));
const profile = vi.hoisted(() => ({ current: { currentTeacher: { id: 'parent' } } }));
const invalidation = vi.hoisted(() => ({}));
vi.mock('../../runtime/useSchoolInvalidation.js', () => ({
  useSchoolInvalidation: ({ refresh }) => { invalidation.refresh = refresh; },
}));
vi.mock("../../schoolApi.js", () => ({ schoolApi: api }));
vi.mock("../TeacherProfileContext.jsx", () => ({ useTeacherProfileOptional: () => profile.current }));

const ok = (data) => ({ ok: true, status: 200, data });
const text = (value) => ({ blocks: [{ type: 'text', text: value }] });
const REPORT = { learnerId: 'kid', decks: [
  { id: 'science/cells', title: 'Cells', sessions: [{ sessionId: 's1', startedAt: '2026-08-23T12:00:00.000Z', activeSeconds: 240, reviews: [
    { at: '2026-08-23T12:01:00.000Z', cardId: 'a', rating: 'again', mode: 'review', direction: 'front_to_back', front: text('Cell'), back: text('Unit of life') },
    { at: '2026-08-23T12:02:00.000Z', cardId: 'b', rating: 'good', mode: 'review', direction: 'back_to_front', front: text('Nucleus'), back: text('Control centre') },
  ] }] },
  { id: 'unrelated', title: 'Never touched', sessions: [] },
] };

describe('FlashcardReviewsPanel', () => {
  beforeEach(() => {
    api.flashcardTeacherReport.mockReset();
    profile.current = { currentTeacher: { id: 'parent' } };
    api.flashcardTeacherReport.mockResolvedValue(ok(REPORT));
  });

  it('holds historical reviews without enrollment and ignores a late response for another learner', async () => {
    const previous = Promise.withResolvers();
    const current = Promise.withResolvers();
    api.flashcardTeacherReport.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise);
    const { container, rerender } = render(<FlashcardReviewsPanel learnerId="previous" />);
    const shape = () => container.querySelector('.teacher-panel[data-state="loading"] [aria-hidden="true"] .teacher-flashcard-deck');
    expect(shape()).toBeTruthy();
    expect(shape().querySelector('.teacher-panel__subtitle')).toBeTruthy();
    expect(shape().querySelectorAll('.teacher-ladder-day').length).toBeGreaterThan(0);
    expect(shape().querySelector('button, a, [tabindex]')).toBeNull();
    rerender(<FlashcardReviewsPanel learnerId="kid" />);
    expect(shape()).toBeTruthy();
    await act(async () => current.resolve(ok(REPORT)));
    expect(screen.getByText('Cells')).toBeInTheDocument();
    await act(async () => previous.resolve(ok({ decks: [{ ...REPORT.decks[0], title: 'Previous learner deck' }] })));
    expect(screen.queryByText('Previous learner deck')).toBeNull();
    expect(screen.getByText('Cells')).toBeInTheDocument();
  });

  it('removes known reviews immediately on teacher change and retries a failed report', async () => {
    const { rerender } = render(<FlashcardReviewsPanel learnerId="kid" />);
    await screen.findByText('Cells');
    profile.current = { currentTeacher: { id: 'other' } };
    api.flashcardTeacherReport.mockResolvedValueOnce({ ok: false, status: 503 });
    rerender(<FlashcardReviewsPanel learnerId="kid" />);
    expect(screen.queryByText('Cells')).toBeNull();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Cells')).toBeInTheDocument();
    expect(api.flashcardTeacherReport).toHaveBeenLastCalledWith({ learnerId: 'kid', actorId: 'other' });
  });

  it('keeps known reviews through a failed refresh until the learner changes', async () => {
    const { rerender } = render(<FlashcardReviewsPanel learnerId="kid" />);
    await screen.findByText('Cells');
    const refresh = Promise.withResolvers();
    api.flashcardTeacherReport.mockReturnValueOnce(refresh.promise);
    act(() => { invalidation.refresh(); });
    rerender(<FlashcardReviewsPanel learnerId="kid" enrolledDeckIds={['unrelated', 'science/cells']} />);
    expect(screen.getByText('Never touched')).toBeInTheDocument();
    rerender(<FlashcardReviewsPanel learnerId="kid" enrolledDeckIds={['science/cells', 'unrelated']} />);
    expect(api.flashcardTeacherReport).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Cells')).toBeInTheDocument();
    await act(async () => refresh.resolve({ ok: false, status: 503 }));
    expect(screen.getByText('Cells')).toBeInTheDocument();
    expect(screen.getByText('Never touched')).toBeInTheDocument();
    rerender(<FlashcardReviewsPanel learnerId="kid" />);
    expect(screen.queryByText('Never touched')).toBeNull();
    expect(screen.getByText('Cells')).toBeInTheDocument();
    api.flashcardTeacherReport.mockResolvedValueOnce(ok({ decks: [] }));
    rerender(<FlashcardReviewsPanel learnerId="other" />);
    expect(screen.queryByText('Cells')).toBeNull();
    await waitFor(() => expect(screen.queryByText('Flashcard reviews')).toBeNull());
  });

  it('prompts without requesting a report when no teacher is selected', async () => {
    profile.current = null;
    await act(async () => { render(<FlashcardReviewsPanel learnerId="kid" />); });
    expect(screen.getByText(/Pick a teacher/)).toBeInTheDocument();
    expect(api.flashcardTeacherReport).not.toHaveBeenCalled();
  });

  it('lists reviewed decks by session, and opens a session into each card and its rating', async () => {
    render(<FlashcardReviewsPanel learnerId="kid" learnerName="Kid" />);
    const head = await screen.findByRole('button', { name: /2 cards · 4 min · 1 Again, 1 Good/ });
    expect(screen.queryByText('Never touched')).toBeNull();
    fireEvent.click(head);
    // The face shown first leads: back_to_front shows the back.
    expect(screen.getByText('Cell').closest('li')).toHaveTextContent('Again');
    expect(screen.getByText('Control centre').closest('li')).toHaveTextContent('Nucleus');
    expect(api.flashcardTeacherReport).toHaveBeenCalledWith({ learnerId: 'kid', actorId: 'parent' });
  });

  it('lists an enrolled deck before its first review, and renders nothing for a learner with no flashcards', async () => {
    const { unmount } = render(<FlashcardReviewsPanel learnerId="kid" enrolledDeckIds={['unrelated']} />);
    expect(await screen.findByText('Never touched')).toBeInTheDocument();
    expect(screen.getByText('No reviews yet.')).toBeInTheDocument();
    unmount();
    api.flashcardTeacherReport.mockResolvedValue(ok({ decks: [{ id: 'unrelated', sessions: [] }] }));
    const { container, rerender } = render(<FlashcardReviewsPanel learnerId="kid" />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    rerender(<FlashcardReviewsPanel learnerId="kid" enrolledDeckIds={['unrelated']} />);
    expect(screen.getByText('unrelated')).toBeInTheDocument();
    rerender(<FlashcardReviewsPanel learnerId="kid" />);
    expect(container).toBeEmptyDOMElement();
    expect(api.flashcardTeacherReport).toHaveBeenCalledTimes(2);
  });

  it('reads a face as its first readable block', () => {
    expect(faceLabel(text('Hi'))).toBe('Hi');
    expect(faceLabel({ blocks: [{ type: 'image', alt: 'A cell' }] })).toBe('A cell');
    expect(faceLabel({ blocks: [{ type: 'image' }] })).toBe('(image)');
    expect(faceLabel(null)).toBeNull();
  });
});
