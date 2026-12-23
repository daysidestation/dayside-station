import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const api = vi.fn();
vi.mock('../../../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: (...a) => api(...a) }));
vi.mock('../../PianoMidiContext.jsx', () => ({ usePianoMidi: () => ({ speakerConnected: true }) }));
vi.mock('../../usePianoLessonGate.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, default: (learnerId) => actual.default(learnerId ?? 'guest') };
});
import { ActivePianoProvider } from '../../PianoConfig.jsx';
import { PianoUserProvider } from '../../PianoUserContext.jsx';
import { __clearPianoListCache } from '../../usePianoList.js';
import { contentSegment, idSegment, listPath, queuePath } from '../../contentPaths.js';
import { openPianoCourseLesson } from '../../pianoContentOpen.js';
import { buildWatchLogPayload } from './watchLog.js';
import { Videos } from './Videos.jsx';

const COURSE = 'files:video/piano-courses/First & best #1';
const LESSON = `${COURSE}/01-five notes.mp4`;
const playable = {
  info: { title: 'First & best' }, parents: { [COURSE]: { index: 1, title: 'First & best' } }, isSequential: false,
  items: [{ id: LESSON, contentId: LESSON, title: 'Five notes', duration: 9, parentId: COURSE, itemIndex: 1 }],
};
const Where = () => <output data-testid="where">{useLocation().pathname}</output>;
const Player = ({ lecture, onBack }) => <div><p>Playing {lecture.contentId}</p><button type="button" onClick={onBack}>Leave</button></div>;
const open = (at) => render(
  <MemoryRouter initialEntries={[at]}>
    <Where />
    <ActivePianoProvider pianoId="test" config={{ videos: { collections: [{ label: 'Lessons', collections: ['files:video/piano-courses'] }] }, voices: [], midi: {}, inactivityMinutes: 10 }}>
      <PianoUserProvider pianoId="test"><Routes><Route path="videos/*" element={<Videos PlayerComponent={Player} />} /></Routes></PianoUserProvider>
    </ActivePianoProvider>
  </MemoryRouter>,
);
const courseUrl = `/videos/${encodeURIComponent(COURSE)}`;
const lessonUrl = `${courseUrl}/${encodeURIComponent(LESSON)}`;

beforeEach(() => {
  __clearPianoListCache();
  api.mockReset();
  api.mockImplementation(async (path) => {
    if (path === 'api/v1/list/files/video/piano-courses') return { items: [{ id: COURSE, title: 'First & best' }] };
    if (path.startsWith(`api/v1/piano/courses/${encodeURIComponent(COURSE)}/playable`)) return playable;
    return {};
  });
});
afterEach(cleanup);

describe('courses kept as folders', () => {
  it('lists them, opens one, plays a lesson and comes back', async () => {
    open('/videos');
    fireEvent.click(await screen.findByTitle('First & best'));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(courseUrl));
    fireEvent.click((await screen.findByText('Five notes')).closest('button'));
    expect(await screen.findByText(`Playing ${LESSON}`)).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe(lessonUrl);
    fireEvent.click(screen.getByText('Leave'));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(courseUrl));
  });

  it('opens a lesson straight from its address', async () => {
    open(lessonUrl);
    expect(await screen.findByText(`Playing ${LESSON}`)).toBeTruthy();
  });

  it('opens a lesson from the home desk', () => {
    const navigate = vi.fn();
    expect(openPianoCourseLesson({ courseId: COURSE, lessonId: LESSON, basePath: '', navigate })).toBe(true);
    expect(navigate).toHaveBeenCalledWith(lessonUrl);
  });
});

describe('library addresses', () => {
  it('leaves every Plex address as it was', () => {
    for (const id of ['440630', 'plex:440630']) {
      expect(listPath(id)).toBe('api/v1/list/plex/440630');
      expect(queuePath(id)).toBe('api/v1/queue/plex:440630');
      expect(idSegment(id)).toBe('440630');
    }
    expect(contentSegment('plex:7')).toBe('plex:7');
    expect(buildWatchLogPayload({ contentId: 'plex:7' }).type).toBe('plex');
    expect(buildWatchLogPayload({ contentId: '7' }).type).toBe('plex');
  });
  it('names the source of any other library', () => {
    expect(queuePath('files:audio/our albums/one')).toBe('api/v1/queue/files/audio/our%20albums/one');
    expect(buildWatchLogPayload({ contentId: LESSON }).type).toBe('files');
  });
});
