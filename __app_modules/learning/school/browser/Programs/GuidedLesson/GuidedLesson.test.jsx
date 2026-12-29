import { it, expect, vi } from 'vitest';
import { render, fireEvent, screen, act } from '@testing-library/react';
import GuidedLesson from './GuidedLesson.jsx';
import { registry } from './registry.js';
import { DEFAULT_COPY, SCREEN_SECTIONS } from '../../../server/application/guidedLesson/copy.mjs';

// Every view carries the screen's words from the server's copy map.
const ui = Object.fromEntries(SCREEN_SECTIONS.map((section) => [section, DEFAULT_COPY[section]]));
const voices = { en: 'English', ko: 'Korean' };

const sitting = {
  ui,
  voices,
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
      mistake: 'unsure',
      feedback: "I couldn't check that one. Type just the words for the blank.",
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
  // Every question on the page is a tick box; the button says what happens next.
  fireEvent.click(screen.getByRole('button', { name: /question \(3\) not done/ }));
  click('Continue with the 1 I still need to do');
  expect(await screen.findByLabelText('Your answer')).toHaveFocus();
  expect(dispatch.mock.calls[0][0]).toMatchObject({
    type: 'inventory',
    value: [2],
    revision: 2,
    sittingId: 's',
    target: 't',
  });
  expect(screen.getAllByRole('textbox')).toHaveLength(1);
  click('Teach me this');
  fireEvent.click(await screen.findByRole('button', { name: 'Worry' }));
  expect(await screen.findByText(/couldn't check that one/i)).toBeVisible();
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
it('narrates a new screen on arrival, repeats on request and cancels on exit', async () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const audio = [
    { handle: 'a', lang: 'en', label: 'Hear where to write', narrate: true },
    { handle: 'b', lang: 'ko', label: 'Hear the question', narrate: true },
  ];
  const view = { ...sitting, allowed: ['play', 'answer'], audio };
  const dispatch = vi.fn(async () => ({ ...view, clip: { audio: 'YQ==', contentType: 'audio/mpeg' } }));
  render(<GuidedLesson sitting={view} dispatch={dispatch} onExit={vi.fn()} />);
  await act(async () => {});
  expect(dispatch.mock.calls[0][0]).toMatchObject({ type: 'play', value: 'a' });
  expect(play).toHaveBeenCalledTimes(1);
  await act(async () => play.mock.instances[0].onended());
  expect(dispatch.mock.calls[1][0].value).toBe('b');
  expect(screen.getByRole('button', { name: 'Hear the question' })).toBeVisible();
  await act(async () => click('Repeat'));
  expect(dispatch.mock.calls[2][0].value).toBe('a');
  await act(async () => click('Save and exit'));
  expect(pause).toHaveBeenCalled();
  play.mockRestore();
  pause.mockRestore();
});
it('offers one Listen button when the browser blocks autoplay', async () => {
  const blocked = Object.assign(Error('blocked'), { name: 'NotAllowedError' });
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValueOnce(blocked).mockResolvedValue();
  const audio = [{ handle: 'a', lang: 'en', label: 'Hear it in English', narrate: true }];
  const view = { ...sitting, allowed: ['play', 'answer'], audio };
  const dispatch = vi.fn(async () => ({ ...view, clip: { audio: 'YQ==', contentType: 'audio/mpeg' } }));
  render(<GuidedLesson sitting={view} dispatch={dispatch} />);
  const listen = await screen.findByRole('button', { name: 'Listen' });
  expect(screen.queryByText(/Audio unavailable/)).toBeNull();
  await act(async () => fireEvent.click(listen));
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(play).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('button', { name: 'Listen' })).toBeNull();
  play.mockRestore();
});
it('teaches on its own card with a play button per example, then continues', async () => {
  const teach = {
    ...sitting,
    stage: 'teach',
    allowed: ['continue', 'pageDone', 'play'],
    location: { book: 'Workbook', page: 17, exercise: 1, part: 1 },
    progress: undefined,
    prompt: undefined,
    teach: {
      skill: 'permission',
      title: 'Asking permission',
      rule: 'Verb + 아도 돼요? asks if it is allowed.',
      explain: 'Use this to ask if you may do something.',
      examples: [{ ko: '여기서 수영해도 돼요?', gloss: 'Can we swim here?' }],
      next: { book: 'Workbook', page: 17, exercise: 1, part: 1 },
    },
    audio: [
      { handle: 'e', lang: 'en', label: 'Hear it in English', example: 0 },
      { handle: 'k', lang: 'ko', label: 'Hear it in Korean', example: 0 },
    ],
  };
  const dispatch = vi
    .fn()
    .mockResolvedValueOnce(teach)
    .mockResolvedValueOnce({ ...sitting, revision: 3 });
  render(<GuidedLesson sitting={teach} dispatch={dispatch} />);
  expect(screen.getByRole('heading', { name: 'Learn: Asking permission' })).toBeVisible();
  expect(screen.getByText('여기서 수영해도 돼요?')).toBeVisible();
  expect(screen.getByText('Can we swim here?')).toBeVisible();
  expect(screen.getByText(/open your Workbook to page 17, exercise 1/)).toBeVisible();
  expect(screen.queryByText('Lesson tutor')).toBeNull();
  await act(async () => click('Hear in Korean: 여기서 수영해도 돼요?'));
  expect(dispatch.mock.calls[0][0]).toMatchObject({ type: 'play', value: 'k' });
  await act(async () => click('Got it — let’s practise'));
  expect(dispatch.mock.calls[1][0].type).toBe('continue');
  expect(await screen.findByLabelText('Your answer')).toBeVisible();
});
it('names the printed place and offers skip and whole-page done when allowed', async () => {
  const pageItems = [
    { id: 'a', exercise: 4, part: 1, label: 'Exercise 4 · Question (1)', about: 'Pick the reply.', done: true },
    { id: 'b', exercise: 4, part: 2, label: 'Exercise 4 · Question (2)', about: 'Pick the reply.', done: false },
    { id: 'c', exercise: 4, part: 3, label: 'Exercise 4 · Question (3)', done: false },
  ];
  const view = { ...sitting, pageItems, allowed: ['answer', 'skip', 'pageDone', 'defer'] };
  const dispatch = vi.fn(async () => ({ ...sitting, revision: 3, stage: 'done' }));
  render(<GuidedLesson sitting={view} dispatch={dispatch} />);
  expect(screen.getAllByText('Workbook p.22 · Exercise 4 · Question (2)')[0]).toBeVisible();
  expect(screen.getByText('Question 2 of 3 in this exercise')).toBeVisible();
  await act(async () => click('I already did some of this page'));
  expect(dispatch).not.toHaveBeenCalled();
  // Only unfinished questions are listed; nothing can be marked until one is ticked.
  const boxes = screen.getAllByRole('button', { name: /not done$/ });
  expect(boxes).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Tap the ones you did' })).toBeDisabled();
  // The top half only: just the tapped question is reported.
  fireEvent.click(boxes[0]);
  await act(async () => click('Mark 1 as done'));
  expect(dispatch.mock.calls[0][0]).toMatchObject({ type: 'pageDone', value: { ids: ['b'] } });
});
it('hides skip before an attempt', () => {
  render(<GuidedLesson sitting={sitting} dispatch={vi.fn()} />);
  expect(screen.queryByRole('button', { name: 'Skip this one' })).toBeNull();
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
  expect(screen.getByText('Count the words')).toBeVisible();
  expect(screen.getByText(/Check all 4 lines/)).toBeVisible();
  rerender(
    <GuidedLesson registry={other} sitting={{ ...count, topic: 'shapes', revision: 3 }} dispatch={vi.fn()} />,
  );
  expect(screen.getByText('Count the stars')).toBeVisible();
  expect(screen.getByText(/Look at the sky/)).toBeVisible();
  expect(screen.queryByText(/Check all|Count the words/)).toBeNull();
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
it('jumps to any page from the rail and steps to the previous or next page', async () => {
  const pages = [
    { lessonId: 'l3', lesson: 'Lesson 3', book: 'Workbook', page: 16, done: 2, total: 2 },
    { lessonId: 'l3', lesson: 'Lesson 3', book: 'Workbook', page: 17, done: 0, total: 7, current: true },
    { lessonId: 'l3', lesson: 'Lesson 3', book: 'Textbook', page: 34, done: 1, total: 3 },
    { lessonId: 'l4', lesson: 'Lesson 4', book: 'Workbook', page: 20, done: 0, total: 4 },
  ];
  const view = { ...sitting, allowed: ['answer', 'goto'], pages, page: { done: 0, total: 7 } };
  const dispatch = vi.fn(async () => view);
  render(<GuidedLesson sitting={view} dispatch={dispatch} />);
  expect(screen.getByText('Lesson 3')).toBeVisible();
  expect(screen.getByText('Lesson 4')).toBeVisible();
  expect(screen.getByText(/0 of 7 done on this page/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Workbook page 16, 2 of 2 done' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  await act(async () => click('Workbook page 20, 0 of 4 done'));
  expect(dispatch.mock.calls[0][0]).toMatchObject({ type: 'goto', value: { book: 'Workbook', page: 20 } });
  await act(async () => click('Next page'));
  expect(dispatch.mock.calls[1][0].value).toEqual({ book: 'Textbook', page: 34 });
});
it('shows every line of a passage at once, each with its English under it', async () => {
  const view = {
    ...sitting,
    allowed: ['answer', 'play'],
    context: [
      { ko: '편지를 받았어요.', en: 'I got a letter.', vocab: [{ ko: '편지', en: 'letter' }] },
      { ko: '화가 풀렸어요.', en: 'I stopped being angry.' },
    ],
    audio: [
      { handle: 'k0', lang: 'ko', line: 0 },
      { handle: 'e0', lang: 'en', line: 0 },
    ],
  };
  const dispatch = vi.fn(async () => view);
  render(<GuidedLesson sitting={view} dispatch={dispatch} />);
  expect(screen.getByText('편지를 받았어요.')).toBeVisible();
  expect(screen.getByText('I got a letter.')).toBeVisible();
  expect(screen.getByText('letter')).toBeVisible();
  // The question line must never hide behind taps: every line shows at once.
  expect(screen.getByText('화가 풀렸어요.')).toBeVisible();
  expect(screen.getByText('I stopped being angry.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Next line' })).toBeNull();
  await act(async () => click('Hear line 1'));
  expect(dispatch.mock.calls[0][0]).toMatchObject({ type: 'play', value: 'k0' });
});

it('marks a whole page with no list when every question is ticked', async () => {
  const pageItems = [
    { id: 'b', exercise: 4, part: 2, label: 'Exercise 4 · Question (2)', done: false },
    { id: 'c', exercise: 4, part: 3, label: 'Exercise 4 · Question (3)', done: false },
  ];
  const view = { ...sitting, pageItems, allowed: ['answer', 'pageDone'] };
  const dispatch = vi.fn(async () => ({ ...sitting, revision: 3, stage: 'done' }));
  render(<GuidedLesson sitting={view} dispatch={dispatch} />);
  await act(async () => click('I already did some of this page'));
  // Tapping the exercise name marks its whole row.
  fireEvent.click(screen.getByRole('button', { name: 'Exercise 4' }));
  await act(async () => click('All of Workbook p.22 is done'));
  expect(dispatch.mock.calls[0][0].type).toBe('pageDone');
  expect(dispatch.mock.calls[0][0].value).toBeUndefined();
});

it('jumps straight to another exercise on the page', async () => {
  const exercises = [
    { exercise: 1, done: 3, total: 3, current: false },
    { exercise: 2, done: 0, total: 3, current: false },
    { exercise: 4, done: 0, total: 3, current: true },
  ];
  const view = { ...sitting, exercises, allowed: ['answer', 'goto'] };
  const dispatch = vi.fn(async () => view);
  render(<GuidedLesson sitting={view} dispatch={dispatch} />);
  expect(screen.getByRole('button', { name: /Exercise 1/ })).toBeDisabled();
  expect(screen.getByRole('button', { name: /Exercise 4/ })).toBeDisabled();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Exercise 2/ })));
  expect(dispatch.mock.calls[0][0]).toMatchObject({ type: 'goto', value: { book: 'Workbook', page: 22, exercise: 2 } });
});

it('asks before leaving the lesson, and keeps working on request', async () => {
  const onExit = vi.fn();
  const dispatch = vi.fn(async () => ({ ...sitting, stage: 'closed' }));
  render(<GuidedLesson sitting={sitting} dispatch={dispatch} onExit={onExit} />);
  click('Save and exit');
  expect(screen.getByText('Leave the lesson? Your place is saved.')).toBeVisible();
  expect(dispatch).not.toHaveBeenCalled();
  click('Keep working');
  expect(screen.queryByText('Leave the lesson? Your place is saved.')).toBeNull();
  click('Save and exit');
  await act(async () => click('Leave'));
  expect(dispatch.mock.calls[0][0].type).toBe('close');
});

it('shows the answer to write in the book once the hints run out', () => {
  render(<GuidedLesson sitting={{ ...sitting, reveal: '풀렸어요' }} dispatch={vi.fn()} />);
  expect(screen.getByText('풀렸어요')).toBeInTheDocument();
  expect(screen.getByText(/write it in your book/)).toBeInTheDocument();
});

it('shows the printed spelling when he was right with a slip', () => {
  render(
    <GuidedLesson
      sitting={{
        ...sitting,
        stage: 'transfer',
        text: '풀렸어요',
        correction: '풀렸어요',
        correctionLead: 'Right! In your book write:',
        response: { use: 'paper@1' },
        paper: 'write',
        allowed: ['confirm', 'defer'],
      }}
      dispatch={vi.fn()}
    />,
  );
  expect(screen.getByText(/Right! In your book write:/)).toBeInTheDocument();
  expect(screen.getByText('풀렸어요')).toBeInTheDocument();
});

it('shows the line the server chose above the wording to write, for credit for trying', () => {
  render(
    <GuidedLesson
      sitting={{
        ...sitting,
        stage: 'transfer',
        text: '왼쪽이 더 큰 것 같아요',
        correction: '왼쪽이 더 큰 것 같아요',
        correctionLead: 'Nice try! A good way to write it:',
        response: { use: 'paper@1' },
        paper: 'write',
        allowed: ['confirm', 'defer'],
      }}
      dispatch={vi.fn()}
    />,
  );
  expect(screen.getByText(/Nice try! A good way to write it:/)).toBeInTheDocument();
  expect(screen.getByText('왼쪽이 더 큰 것 같아요')).toBeInTheDocument();
});

it('shows his own open answer as typed, with a note to check the spelling', () => {
  render(
    <GuidedLesson
      sitting={{
        ...sitting,
        stage: 'transfer',
        text: '노란 동그라미가 더 커 보이는 거 같아요',
        correction: null,
        feedback: 'Good guess! Check your sentence once more before you write it in your book.',
        response: { use: 'paper@1' },
        paper: 'write',
        allowed: ['confirm', 'defer'],
      }}
      dispatch={vi.fn()}
    />,
  );
  expect(screen.getByText('노란 동그라미가 더 커 보이는 거 같아요')).toBeInTheDocument();
  expect(screen.getByText(/Check your sentence once more/)).toHaveAttribute('role', 'status');
  expect(screen.queryByText(/Right! In your book write:/)).toBeNull();
});

it('says why an answer missed, above the input, as a status', () => {
  render(
    <GuidedLesson
      sitting={{ ...sitting, mistake: 'near', feedback: 'Very close. Check the bottom letter (받침).' }}
      dispatch={vi.fn()}
    />,
  );
  const status = screen.getByText('Very close. Check the bottom letter (받침).');
  expect(status).toHaveAttribute('role', 'status');
  expect(status).toHaveClass('gl-feedback');
  expect(
    status.compareDocumentPosition(screen.getByLabelText('Your answer')) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  // The wording is the server's; the screen has no copy of its own.
  expect(screen.queryByText(/Almost there|Take another look/)).toBeNull();
});
it('offers an optional proof for a star, with Prove it and No thanks, then shows the kind note', async () => {
  const offer = {
    ...sitting,
    stage: 'offerCheck',
    allowed: ['prove', 'decline', 'pageDone', 'goto'],
    prompt: undefined,
    response: undefined,
    offer: { question: 'Want to prove one for a ★? (optional)', optional: true },
  };
  const dispatch = vi
    .fn()
    .mockResolvedValueOnce({ ...sitting, revision: 3, stage: 'check', proof: true, allowed: ['answer', 'decline'] })
    .mockResolvedValueOnce({
      ...sitting,
      revision: 4,
      notice: "That's OK, it's marked as done. On to the next one.",
    });
  render(<GuidedLesson sitting={offer} dispatch={dispatch} />);
  expect(screen.getByText('Want to prove one for a ★? (optional)')).toBeVisible();
  expect(screen.queryByLabelText('Your answer')).toBeNull();
  expect(screen.getByRole('button', { name: 'No thanks' })).toBeEnabled();
  await act(async () => click('Prove it'));
  expect(dispatch.mock.calls[0][0].type).toBe('prove');
  // The proof itself can still be declined.
  expect(await screen.findByRole('heading', { name: 'Prove it for a ★' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'No thanks' })).toBeVisible();
  fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: '가' } });
  await act(async () => click('Check'));
  expect(await screen.findByText("That's OK, it's marked as done. On to the next one.")).toBeVisible();
});
it('declines the star offer with No thanks', async () => {
  const offer = {
    ...sitting,
    stage: 'offerCheck',
    allowed: ['prove', 'decline'],
    prompt: undefined,
    response: undefined,
    offer: { question: 'Want to prove one for a ★? (optional)', optional: true },
  };
  const dispatch = vi.fn(async () => ({ ...sitting, revision: 3 }));
  render(<GuidedLesson sitting={offer} dispatch={dispatch} />);
  await act(async () => click('No thanks'));
  expect(dispatch.mock.calls[0][0].type).toBe('decline');
});
it('shows the minutes left today only when ten or fewer remain', () => {
  const { unmount } = render(
    <GuidedLesson sitting={{ ...sitting, timeLeftMin: 11, timeLeft: '11 min left today' }} dispatch={vi.fn()} />,
  );
  expect(screen.queryByText(/min left today/)).toBeNull();
  unmount();
  render(<GuidedLesson sitting={{ ...sitting, timeLeftMin: 10, timeLeft: '10 min left today' }} dispatch={vi.fn()} />);
  expect(screen.getByText('10 min left today')).toBeVisible();
});
it("says the day's time is up, not all set, when the time limit ends the lesson", () => {
  const { unmount } = render(
    <GuidedLesson
      sitting={{ ...sitting, stage: 'done', timeUp: "That's today's time. Ask a grown-up if you need more.", timeLeftMin: 0 }}
      dispatch={vi.fn()}
    />,
  );
  expect(screen.getByText("That's today's time. Ask a grown-up if you need more.")).toBeVisible();
  expect(screen.queryByText('All set for today')).toBeNull();
  expect(screen.queryByText(/min left today/)).toBeNull();
  unmount();
  render(<GuidedLesson sitting={{ ...sitting, stage: 'done' }} dispatch={vi.fn()} />);
  expect(screen.getByText('All set for today')).toBeVisible();
});
it('reopens and carries on when the sitting went stale, and shows the failure only if the reopen fails', async () => {
  const stale = { ok: false, status: 409, json: async () => ({}) };
  const fetch = vi
    .spyOn(window, 'fetch')
    .mockResolvedValueOnce({ ok: true, json: async () => sitting })
    .mockResolvedValueOnce(stale)
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({ ...sitting, sittingId: 's2', revision: 1, stage: 'done' }),
    })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ...sitting, sittingId: 's3' }) })
    .mockResolvedValueOnce(stale)
    .mockRejectedValueOnce(Error());
  const { unmount } = render(<GuidedLesson learnerId="a" courseId="b" grant="g" />);
  await screen.findByLabelText('Your answer');
  click('Hint');
  expect(await screen.findByText('All set for today')).toBeVisible();
  expect(screen.queryByText(/couldn.t connect/)).toBeNull();
  expect(fetch.mock.calls[2][0]).toBe('/api/v1/school/guided-lesson/a/b/open');
  unmount();
  render(<GuidedLesson learnerId="a" courseId="b" grant="g" />);
  await screen.findByLabelText('Your answer');
  click('Hint');
  expect(await screen.findByText(/couldn.t connect/)).toBeVisible();
  fetch.mockRestore();
});
it("shows the course's own words for the screen, sent in the view", () => {
  const words = {
    ...ui,
    screen: { ...ui.screen, later: 'Save it for tomorrow', yourAnswer: 'Type here' },
    titles: { ...ui.titles, target: 'Your turn' },
  };
  render(<GuidedLesson sitting={{ ...sitting, ui: words }} dispatch={vi.fn()} />);
  expect(screen.getByText('Your turn')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Save it for tomorrow' })).toBeVisible();
  expect(screen.getByLabelText('Type here')).toBeVisible();
});

it('numbers a printed choice list as printed', () => {
  render(
    <GuidedLesson
      sitting={{
        ...sitting,
        context: [
          { ko: '놀아도 돼요', en: 'May I play?', label: '①' },
          { ko: '놀아서 돼요', en: 'Playing, so OK', label: '②' },
        ],
      }}
      dispatch={vi.fn()}
    />,
  );
  expect(screen.getByText('①')).toBeInTheDocument();
  expect(screen.getByText('놀아도 돼요')).toBeInTheDocument();
  expect(screen.getByText('②')).toBeInTheDocument();
});

it('says the audio is missing and how to go on, where the recording would play', () => {
  const note = "The audio for this one isn't on the tablet. Use your CD (track 9) if you have it, or ask a grown-up to read it. Then answer, or tap I already did this.";
  render(<GuidedLesson sitting={{ ...sitting, audioMissing: { track: '9', note } }} dispatch={vi.fn()} />);
  expect(screen.getByText(note)).toBeInTheDocument();
});

it('shows the English under the text to write in the book', () => {
  render(
    <GuidedLesson
      sitting={{
        ...sitting,
        stage: 'transfer',
        text: '풀렸어요',
        correction: '풀렸어요',
        correctionLead: 'Right! In your book write:',
        textEnglish: ['I read the letter Woojin gave me, and my anger went away.'],
        response: { use: 'paper@1' },
        paper: 'write',
        allowed: ['confirm', 'defer'],
      }}
      dispatch={vi.fn()}
    />,
  );
  expect(screen.getByText('I read the letter Woojin gave me, and my anger went away.')).toBeInTheDocument();
});

it('sends directed input through the host and waits for the native sitting', () => {
  const direct = vi.fn();
  const dispatch = vi.fn();
  const view = { ...sitting, target: undefined, sittingId: undefined, allowed: ['answer'] };
  const { rerender } = render(<GuidedLesson sitting={view} direct={direct} dispatch={dispatch} />);
  fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: '가' } });
  click('Check');
  expect(direct).toHaveBeenCalledWith({ type: 'guided', operation: 'answer', value: '가' });
  expect(dispatch).not.toHaveBeenCalled();
  rerender(<GuidedLesson sitting={{ ...view, revision: 3, stage: 'done' }} direct={direct} />);
  expect(screen.getByText('Done')).toBeVisible();
});
