import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import GuidedLessonProgress from './GuidedLessonProgress.jsx';

it('reads staff-only progress, distinguishing help from mastery without displaying raw flags', async () => {
  const data = {
    issues: ['Track unavailable'],
    targets: [
      {
        id: 'a',
        mission: 'teacher',
        location: { book: 'Workbook', page: 24, exercise: 1, part: 2 },
        status: 'help',
        assisted: true,
        misses: 2,
        credit: 'try',
      },
    ],
    skills: { verbs: { rung: 'recognize', independentPasses: 1, dueDay: '2026-12-18' } },
    evidence: [
      { type: 'hint', targetId: 'a' },
      { mistake: 'spacing', neutral: true },
    ],
    flags: [{ reason: 'rapid', action: 'answer', time: 1000, expiry: 30000, text: 'private' }],
  };
  const read = vi.fn(async () => ({ ok: true, json: async () => data }));
  vi.stubGlobal('fetch', read);
  try {
    const { container } = render(<GuidedLessonProgress learnerId="kid" courseId="ko" />);
    await screen.findByText(/Track unavailable/);
    expect(read.mock.calls[0][0]).toBe('/api/v1/school/guided-lesson/staff/kid/ko');
    for (const item of [
      'Workbook',
      '24',
      'help',
      'assisted',
      'credit for trying',
      '2 misses',
      'recognize',
      '2026-12-18',
      '1 hint',
      'spacing',
      'rapid',
    ])
      expect(container.textContent).toContain(item);
    expect(container.textContent).not.toContain('private');
    expect(screen.queryByRole('button')).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});
