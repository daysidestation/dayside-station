import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { Courses } from './Courses.jsx';

const future = { v7_startTransition: true, v7_relativeSplatPath: true };

async function observed() {
  const sockets = [];
  const api = {
    assigned: async () => ({ courses: [{ runId: 'r', participantId: 'sam', name: 'Sam', discipline: 'piano', title: 'Scales',
      sessionId: 'lesson', entries: [{ title: 'One', date: null }] }] }),
    activitySocket() {
      const socket = { readyState: 1, frames: [], close() { this.readyState = 3; },
        send(text) { this.frames.push(JSON.parse(text)); },
        receive(frame) { act(() => this.onmessage({ data: JSON.stringify(frame) })); } };
      sockets.push(socket);
      return socket;
    },
  };
  render(<MemoryRouter future={future} initialEntries={['/instruct']}><Courses api={api} assigned /></MemoryRouter>);
  act(() => sockets[0].onopen());
  fireEvent.click(await screen.findByRole('button', { name: 'Observe lesson' }));
  const socket = sockets[1];
  act(() => socket.onopen());
  const frame = { type: 'snapshot', sessionId: 'lesson', guidance: true, state: 'ready', revision: 2, activity: 1, total: 3 };
  socket.receive(frame);
  return { socket, frame };
}
const start = () => screen.getByRole('button', { name: 'Start lesson' });
const guides = socket => socket.frames.filter(row => row.type === 'guide');

it('keeps the guidance control until the reply and confirms an accepted tap', async () => {
  const { socket, frame } = await observed();
  fireEvent.click(start());
  expect(guides(socket)).toEqual([expect.objectContaining({ action: 'start', revision: 2, sessionId: 'lesson' })]);
  expect(start().disabled).toBe(true);
  fireEvent.click(start());
  expect(guides(socket)).toHaveLength(1);
  socket.receive({ type: 'guide', status: 'accepted' });
  socket.receive({ ...frame, state: 'active', revision: 3 });
  expect(screen.getByRole('button', { name: 'Pause lesson' }).disabled).toBe(false);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('says someone else is directing when a tap is refused at the same step, and lets the user retry', async () => {
  const { socket, frame } = await observed();
  fireEvent.click(start());
  socket.receive({ type: 'guide', status: 'conflict' });
  expect(socket.frames.at(-1)).toEqual({ type: 'refresh', sessionId: 'lesson' });
  socket.receive(frame);
  expect(screen.getByRole('alert').textContent).toMatch(/Someone else is directing this lesson/);
  expect(start().disabled).toBe(false);
  fireEvent.click(start());
  expect(guides(socket)).toHaveLength(2);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('says the lesson changed when a tap is refused because the step moved on', async () => {
  const { socket, frame } = await observed();
  fireEvent.click(start());
  socket.receive({ type: 'guide', status: 'conflict' });
  socket.receive({ ...frame, state: 'active', revision: 3 });
  expect(screen.getByRole('alert').textContent).toMatch(/The lesson changed before your tap arrived/);
  expect(screen.getByRole('button', { name: 'Pause lesson' }).disabled).toBe(false);
});

it('says nothing was sent when the lesson link is not open, and keeps the control', async () => {
  const { socket } = await observed();
  socket.readyState = 0;
  fireEvent.click(start());
  expect(guides(socket)).toHaveLength(0);
  expect(screen.getByRole('alert').textContent).toMatch(/Not connected/);
  socket.readyState = 1;
  fireEvent.click(start());
  expect(guides(socket)).toHaveLength(1);
});

it('gives the Schedule fold of an assigned course and shows the learner by picture with a cover', async () => {
  await observed();
  const picture = document.querySelector('.instruct-course .instruct-identity img');
  expect(picture.getAttribute('src')).toContain('/static/img/users/sam');
  expect(document.querySelector('.instruct-course .instruct-cover')).toBeTruthy();
  expect(document.querySelector('.instruct-filters nav .instruct-identity img').getAttribute('src')).toContain('/static/img/users/sam');
});

it('counts reviews for the selected learner and draws a cover for a course whose art is missing or broken', async () => {
  const api = {
    courses: async () => ({ courses: [
      { courseId: 'art', title: 'Art', posterUrl: '/poster/art.jpg', learners: [{ id: 'sam', name: 'Sam' }, { id: 'jo', name: 'Jo' }] },
      { courseId: 'math', title: 'Math', learners: [{ id: 'jo', name: 'Jo' }] },
    ] }),
    today: async () => ({ studyDay: '2026-12-29', roster: [{ id: 'sam', reviewCount: 2 }, { id: 'jo', reviewCount: 5 }] }),
  };
  const view = url => render(<MemoryRouter future={future} initialEntries={[url]}><Courses api={api} /></MemoryRouter>);
  const all = view('/instruct');
  const review = await screen.findByRole('link', { name: /Needs review\s*7/ });
  expect(review.getAttribute('href')).toBe('/school/teacher/queue');
  const covers = () => [...document.querySelectorAll('.instruct-course .instruct-title .instruct-cover')];
  expect(covers().map(node => node.tagName)).toEqual(['IMG', 'SPAN']);
  fireEvent.error(covers()[0]);
  expect(covers().map(node => node.tagName)).toEqual(['SPAN', 'SPAN']);
  expect(covers()[0].textContent).not.toMatch(/[A-Za-z]/);
  all.unmount();
  view('/instruct?courseLearner=sam');
  expect(await screen.findByRole('link', { name: /Needs review\s*2/ })).toBeTruthy();
});

it('tells a designated instructor when a guardian joins and leaves without a revision change', async () => {
  const { socket, frame } = await observed();
  socket.receive({ ...frame, guardianPresent: true });
  expect(screen.getByText(/Guardian present/)).toBeTruthy();
  socket.receive(frame);
  expect(screen.queryByText(/Guardian present/)).toBeNull();
});
