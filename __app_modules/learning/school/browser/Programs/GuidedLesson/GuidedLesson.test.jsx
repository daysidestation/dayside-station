import { it, expect, vi } from 'vitest';
import { render, fireEvent, screen, act } from '@testing-library/react';
import GuidedLesson from './GuidedLesson.jsx';
import { registry } from './registry.js';

const sitting = {
  sittingId: 's',
  revision: 2,
  target: 't',
  generation: 0,
  restrictions: {},
  topic: 'korean@1',
  location: { book: 'Workbook', page: 22, exercise: 4, part: 2 },
  progress: { index: 2, total: 3 },
  stage: 'target',
  prompt: ['당연하지.', { field: 'phrase' }, '수첩에도 적어 놨어.'],
  response: { use: 'typed@1' },
  allowed: ['answer', 'teach', 'hint', 'ask', 'defer'],
  audio: [],
};
const click = (name) => fireEvent.click(screen.getByRole('button', { name }));
it('reports one-based positions then focuses one blank, guides, transfers and defers', async () => {
  const dispatch = vi
    .fn()
    .mockResolvedValueOnce({ ...sitting, revision: 3 })
    .mockResolvedValueOnce({
      ...sitting,
      revision: 4,
      stage: 'checkpoint',
      prompt: ['What prompted the action?'],
      response: { use: 'choice@1', with: { options: ['Worry', 'Activity'] } },
      allowed: ['answer'],
    })
    .mockResolvedValueOnce({
      ...sitting,
      revision: 5,
      stage: 'guided',
      mistake: 'spacing',
      prompt: ['Try', { field: 'a' }],
    })
    .mockResolvedValueOnce({
      ...sitting,
      revision: 6,
      stage: 'transfer',
      text: '잊어버릴까 봐',
      response: { use: 'paper@1' },
      allowed: ['confirm', 'defer'],
    })
    .mockResolvedValueOnce({ ...sitting, revision: 7, stage: 'done' });
  render(
    <GuidedLesson
      sitting={{ ...sitting, stage: 'inventory', parts: [2, 3], allowed: ['inventory'] }}
      dispatch={dispatch}
    />,
  );
  click('Part 3');
  click('Continue');
  expect(await screen.findByLabelText('Your answer')).toHaveFocus();
  expect(dispatch.mock.calls[0][0]).toMatchObject({
    type: 'inventory',
    value: [2],
    revision: 2,
    sittingId: 's',
    target: 't',
  });
  expect(screen.getAllByRole('textbox')).toHaveLength(1);
  click('Guide me');
  fireEvent.click(await screen.findByRole('button', { name: 'Worry' }));
  expect(await screen.findByText(/spacing/i)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: '가' } });
  click('Check');
  expect(await screen.findByText('잊어버릴까 봐')).toBeVisible();
  expect(screen.queryByText('당연하지.')).toBeNull();
  click('Come back later');
  expect(await screen.findByText('Done')).toBeVisible();
  expect(dispatch.mock.calls.at(-1)[0].type).toBe('defer');
});
it('accepts another topic and choice, pick, construct, image, audio and paper modules', () => {
  const other = { ...registry, topics: { other: { Prompt: ({ input }) => <>Synthetic {input}</> } } };
  for (const key of ['choice', 'pick', 'construct', 'image', 'audio', 'paper', 'typed'])
    expect(other.modules[key + '@1']).toBeDefined();
  render(
    <GuidedLesson
      registry={other}
      sitting={{ ...sitting, topic: 'other', response: { use: 'pick@1', with: { options: ['one', 'two'] } } }}
      dispatch={vi.fn()}
    />,
  );
  expect(screen.getByText(/Synthetic/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'two' })).toBeVisible();
});
it('drops an interrupted reply and clip when the sitting changes', async () => {
  let resolve;
  const dispatch = vi.fn(() => new Promise((r) => (resolve = r)));
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play');
  const { rerender } = render(<GuidedLesson sitting={sitting} dispatch={dispatch} />);
  click('Hint');
  rerender(
    <GuidedLesson
      sitting={{ ...sitting, generation: 1, restrictions: { progression: true }, allowed: [] }}
      dispatch={dispatch}
    />,
  );
  await act(async () =>
    resolve({ ...sitting, revision: 3, reply: 'old', clip: { audio: 'AA==', contentType: 'audio/mpeg' } }),
  );
  expect(screen.queryByText('old')).toBeNull();
  expect(screen.getByLabelText('Your answer')).toBeDisabled();
  expect(play).not.toHaveBeenCalled();
  play.mockRestore();
});
it('opens and resumes with a scoped grant and retries with the original key', async () => {
  const fetch = vi
    .spyOn(window, 'fetch')
    .mockResolvedValueOnce({ ok: true, json: async () => sitting })
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ...sitting, revision: 3, stage: 'done' }) });
  render(<GuidedLesson learnerId="a" courseId="b" grant="g" />);
  await screen.findByLabelText('Your answer');
  expect(fetch.mock.calls[0]).toMatchObject([
    '/api/v1/school/guided-lesson/a/b/open',
    { headers: { 'X-School-Guided-Grant': 'g' } },
  ]);
  click('Hint');
  await screen.findByText('Try again');
  click('Try again');
  expect(await screen.findByText('Done')).toBeVisible();
  expect(fetch.mock.calls[1][1].body).toEqual(fetch.mock.calls[2][1].body);
  fetch.mockRestore();
});
it('places the check button after the whole printed phrase', () => {
  render(<GuidedLesson sitting={sitting} dispatch={vi.fn()} />);
  expect(
    screen.getByText('수첩에도 적어 놨어.').compareDocumentPosition(screen.getByText('Check')) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});
it('plays a sequence on request and cancels on exit', async () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const audio = [
    { handle: 'a', lang: 'en' },
    { handle: 'b', lang: 'ko' },
  ];
  const view = { ...sitting, allowed: ['play'], audio };
  const dispatch = vi.fn(async () => ({ ...view, clip: { audio: 'YQ==', contentType: 'audio/mpeg' } }));
  render(<GuidedLesson sitting={view} dispatch={dispatch} onExit={vi.fn()} />);
  expect(play).not.toHaveBeenCalled();
  await act(async () => click('Play both'));
  expect(play).toHaveBeenCalledTimes(1);
  await act(async () => play.mock.instances[0].onended());
  expect(dispatch.mock.calls[1][0].value).toBe('b');
  await act(async () => click('Save and exit'));
  expect(pause).toHaveBeenCalled();
  play.mockRestore();
  pause.mockRestore();
});

it('delegates the counting task and recount instructions to the topic', () => {
  const count = { ...sitting, paper: 'count', lines: 4 };
  const other = {
    ...registry,
    topics: {
      ...registry.topics,
      shapes: { title: () => 'Count the stars', Prompt: ({ input }) => <>Look at the sky {input}</> },
    },
  };
  const { rerender } = render(<GuidedLesson sitting={count} dispatch={vi.fn()} />);
  expect(screen.getByText('Count the word')).toBeVisible();
  expect(screen.getByText(/Check all 4 lines/)).toBeVisible();
  rerender(
    <GuidedLesson registry={other} sitting={{ ...count, topic: 'shapes', revision: 3 }} dispatch={vi.fn()} />,
  );
  expect(screen.getByText('Count the stars')).toBeVisible();
  expect(screen.getByText(/Look at the sky/)).toBeVisible();
  expect(screen.queryByText(/Check all|Count the word/)).toBeNull();
});
it('keeps a partial answer across hint revisions and drops it on a restriction', async () => {
  const hint = { ...sitting, revision: 3, target: 'rotated', cue: 'Use the worry ending.' };
  const dispatch = vi
    .fn()
    .mockResolvedValueOnce(hint)
    .mockResolvedValueOnce({ ...hint, generation: 1, restrictions: { free: true }, allowed: ['hint'] });
  render(<GuidedLesson sitting={sitting} dispatch={dispatch} />);
  const input = () => screen.getByLabelText('Your answer');
  fireEvent.change(input(), { target: { value: '잊어' } });
  click('Hint');
  expect(await screen.findByText(hint.cue)).toBeVisible();
  expect(input()).toHaveValue('잊어');
  await act(async () => click('Check'));
  expect(input()).toHaveValue('');
  expect(input()).toBeDisabled();
});
it('clears a rejected submission even with no revision or generation change', async () => {
  render(<GuidedLesson sitting={sitting} dispatch={async () => ({ ...sitting, structured: true })} />);
  fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'bad' } });
  await act(async () => click('Check'));
  expect(screen.getByLabelText('Your answer')).toHaveValue('');
});
