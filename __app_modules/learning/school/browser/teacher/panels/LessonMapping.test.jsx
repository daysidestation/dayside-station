import { it, expect, vi } from 'vitest';
import { act, waitFor, render, screen, fireEvent } from '@testing-library/react';
import LessonMapping from './LessonMapping.jsx';

let press;
vi.mock('../../../../../../__capabilities/screen-host/browser/input.mjs', () => ({
  acquireGamepadCapture: (callback) => {
    press = callback;
    return () => {};
  },
  acquireGamepadInputHost: () => ({ release() {} }),
  gamepadPresence: () => ({ fresh: true, slots: ['gamepad:0:Twin','gamepad:1:Twin'] }),
  getActionBus: () => ({}),
}));

it('reviews removed and changed questions before explicit adoption', async () => {
  const review = {
    revision: 4,
    removed: ['old'],
    changed: ['q'],
    questions: [{ id: 'q', prompt: 'Pick', options: ['A', 'B'], answerKey: 1, eligible: true }],
  };
  const bindings = { 'gamepad:0:Twin': 'kid', 'gamepad:1:Twin': 'second' };
  const votes = [];
  const view = {
    id: 'attempt',
    index: 0,
    total: 1,
    requirements: [{id:'q', use:'choice@1', response:'each'}],
    roles: {},
    fixedRoster: true,
    references: [],
    revision: 0,
    roster: {
      bindings,
      participants: Object.values(bindings).map((id) => ({ participant_id: id, display: { name: id } })),
    },
    beat: { use: 'choice@1', response: 'each', with: { prompt: 'Choose', options: ['yes', 'no'] } },
    poll: { id: 'p', status: 'open', attributed: true, count: 0 },
  };
  const request = vi.fn(async (url, init) => ({
    ok: true,
    status: 200,
    json: async () => {
      if (url.endsWith('command')) {
        votes.push(JSON.parse(init.body).command);
        return { ...view, revision: votes.length };
      }
      if (url.endsWith('start') || url.endsWith('read')) return view;
      return {
        ...review,
        saved: url.endsWith('adopt') ? { ...JSON.parse(init.body), mappingVersion: 3 } : null,
      };
    },
  }));
  vi.stubGlobal('fetch', request);
  try {
    render(<LessonMapping learnerId="kid" courseId="course" />);
    fireEvent.change(screen.getByLabelText('Lesson ID'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByText('Review publication'));
    await screen.findByText(/Removed.*old/);
    expect(screen.getByText(/Changed.*q/)).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText('Skill for q'), { target: { value: 'reading' } });
    fireEvent.click(screen.getByText('Adopt revision 4'));
    const start = await screen.findByText(/Start revision 4/);
    fireEvent.change(screen.getByLabelText('Skill for q'), { target: { value: 'changed' } });
    expect(start.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Skill for q'), { target: { value: 'reading' } });
    expect(start.disabled).toBe(false);
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
      lessonId: 'abc',
      revision: 4,
      rules: [{ beatId: 'q', skill: 'reading' }],
    });
    fireEvent.click(screen.getByText('Bind next pad'));
    act(() => press({ phase: 'press' }, 'gamepad:0:Twin'));
    fireEvent.change(screen.getByLabelText('Enrolled learner ID'), { target: { value: 'second' } });
    fireEvent.click(screen.getByText('Bind next pad'));
    act(() => press({ phase: 'press' }, 'gamepad:1:Twin'));
    fireEvent.click(screen.getByText(/Start revision 4/));
    expect(JSON.parse(request.mock.calls[2][1].body).mappingVersion).toBe(3);
    expect(JSON.parse(request.mock.calls[2][1].body).bindings).toEqual({
      'gamepad:0:Twin': 'kid',
      'gamepad:1:Twin': 'second',
    });
    await screen.findByText('Choose');
    expect(screen.queryByText(/LB · Names/)).toBeNull();
    act(() => {
      press({ phase: 'press', action: 'button.a' }, 'gamepad:0:Twin');
      press({ phase: 'press', action: 'button.b' }, 'gamepad:1:Twin');
      press({ phase: 'press', action: 'button.a' }, 'gamepad:2:Twin');
    });
    await waitFor(() =>
      expect(votes).toMatchObject([
        { deviceId: 'gamepad:0:Twin', revision: 0, choice: 0 },
        { deviceId: 'gamepad:1:Twin', revision: 1, choice: 1 },
      ]),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});
