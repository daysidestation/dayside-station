import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import { useEffect } from 'react';
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { teacherLocation } from './teacherLocation.js';
import { People } from './People.jsx';
import { InstructApp } from './InstructApp.jsx';

const studyDay = '2026-12-28';
const roster = [{ id: 'a', name: 'Alex' }, { id: 'b', name: 'Blair' }];
const detail = (participantId, text) => ({
  participantId, studyDay, week: [{ day: studyDay, state: 'complete' }],
  feedback: [{ day: studyDay, by: 'Jordan', text }], interventions: [], instructors: [{ id: 'jordan', name: 'Jordan' }], appointments: [],
});

it('keeps old links and rejects late data', async () => {
  expect(teacherLocation(new URL('https://example.test/school/teacher-next/students/a/day?day=2026-12-28#work'))).toMatchObject({route:{learnerId:'a'},search:'?day=2026-12-28',hash:'#work'});
  let resolve;
  const api = { today: async () => ({ roster, studyDay }), person: vi.fn(id => id === 'a' ? new Promise(done => { resolve = done; }) : Promise.resolve(detail(id, 'Current learner'))) };
  const view = id => <MemoryRouter><People api={api} participantId={id} /></MemoryRouter>;
  const { rerender } = render(view('a'));
  await waitFor(() => expect(api.person).toHaveBeenCalledTimes(1));
  rerender(view('b'));
  expect(api.person.mock.calls[0][2].aborted).toBe(true);
  await screen.findByText('Current learner');
  await act(async () => resolve(detail('a', 'Previous learner')));
  expect(screen.queryByText('Previous learner')).toBeNull();
  expect(screen.getByText('Current learner')).toBeTruthy();
  rerender(view('a'));
  expect(screen.queryByText('Current learner')).toBeNull();
});

it.each(['students/a/reading', 'students/a/courses/c%201', 'students/a/history/sessions/s', 'sessions/s', 'students/a/day/2026-12-28'])('preserves %s under both Teacher bases', path => {
  const read = base => teacherLocation(new URL('https://example.test/school/' + base + '/' + path + '?reading=r&return=%2Fx&section=work#here'));
  expect(read('teacher-next')).toEqual(read('teacher'));
  expect(read('teacher').route.kind).not.toBe('not-found');
});

it('retires a late roster when the account read changes', async () => {
  let resolve;
  const today = vi.fn(() => new Promise(done => { resolve = done; }));
  const view = api => <MemoryRouter initialEntries={['/instruct?view=today']}><InstructApp api={api} /></MemoryRouter>;
  const { rerender } = render(view({ today }));
  rerender(view({ today: async () => ({ studyDay, roster }) }));
  await screen.findByText('Alex');
  await act(async () => resolve({ studyDay, roster: [{ id: 'c', name: 'Old account' }] }));
  expect(today.mock.calls[0][0].aborted).toBe(true);
  expect(screen.queryByText('Old account')).toBeNull();
});

it('hides the entire roster after detail denial and rechecks both reads on retry', async () => {
  const api = {
    today: vi.fn(async () => ({ studyDay, roster })),
    person: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(detail('a', 'Allowed')),
  };
  render(<MemoryRouter initialEntries={['/instruct?view=people&participantId=a']}><InstructApp api={api} /></MemoryRouter>);
  await screen.findByRole('alert');
  expect(screen.queryByText('Alex')).toBeNull();
  expect(screen.queryByText('Open Teacher')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Allowed')).toBeTruthy();
  expect(api.today).toHaveBeenCalledTimes(2);
});

it('restores the selected learner, day, focus and scroll after Teacher and on refresh', async () => {
  function Teacher() {
    const navigate = useNavigate();
    return <button onClick={() => navigate(-1)}>Back</button>;
  }
  const api = { today: async () => ({ studyDay, roster }), person: async id => detail(id, 'Feedback') };
  const location = '/instruct?view=people&participantId=b&studyDay=2026-12-28&section=history&return=%2Fschool%3Fx%3D1#review';
  const mount = () => render(<MemoryRouter initialEntries={[location]}><Routes>
    <Route path="/instruct" element={<InstructApp api={api} />} />
    <Route path="/school/teacher/*" element={<Teacher />} />
  </Routes></MemoryRouter>);
  const instance = mount();
  await screen.findByText('Feedback');
  expect(document.activeElement.id).toBe('review');
  screen.getByRole('main').scrollTop = 112;
  const link = screen.getByRole('link', { name: 'Day record' });
  expect(link.getAttribute('href')).toBe('/school/teacher/students/b/day/2026-12-28?participantId=b&studyDay=2026-12-28&section=history&return=%2Fschool%3Fx%3D1#review');
  fireEvent.click(link);
  fireEvent.click(screen.getByText('Back'));
  await screen.findByText('Feedback');
  expect(document.activeElement.id).toBe('review');
  expect(screen.getByRole('main').scrollTop).toBe(112);
  instance.unmount();
  mount();
  expect(await screen.findByRole('heading', { name: 'Blair' })).toBeTruthy();
  expect(screen.getByText('Monday, December 28')).toBeTruthy();
});

it('offers the current week for a malformed bookmark without querying a bogus date', async () => {
  const api = { today: async () => ({ studyDay, roster }), person: vi.fn(async id => detail(id, 'Recovered')) };
  render(<MemoryRouter initialEntries={['/instruct?view=people&studyDay=2026-02-31']}><InstructApp api={api} /></MemoryRouter>);
  await screen.findByRole('alert');
  expect(api.person).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Show this week'));
  expect(await screen.findByText('Recovered')).toBeTruthy();
});

it('shows the appointment time and assigned names on Today and the learner’s week', async () => {
  const appointments = [{ day: studyDay, time: '14:30', title: 'Reading workshop', participantName: 'Alex', instructorName: 'Jordan' }];
  const api = {
    today: async () => ({ studyDay, roster, appointments }),
    person: async id => ({ ...detail(id, 'Feedback'), appointments: id === 'a' ? appointments : [] }),
  };
  render(<MemoryRouter initialEntries={['/instruct?view=today']}><InstructApp api={api} /></MemoryRouter>);
  expect(await screen.findByText('Alex with Jordan')).toBeTruthy();
  expect(screen.getByText('Mon 14:30').dateTime).toBe('2026-12-28T14:30');
  fireEvent.click(screen.getByRole('link', { name: 'Alex' }));
  await screen.findByText('Feedback');
  expect(screen.getByText('Reading workshop')).toBeTruthy();
  fireEvent.click(screen.getByRole('link', { name: 'Blair' }));
  expect(screen.queryByText('Reading workshop')).toBeNull();
  expect(await screen.findByText('No appointments this week.')).toBeTruthy();
});

it('restores focus to the enrollment link on Back', async () => {
  const api = { courses: async () => ({ courses: [{ courseId: 'art', title: 'Art', learners: roster }] }) };
  function Panel() {
    const navigate = useNavigate();
    return <button onClick={() => navigate(-1)}>Back</button>;
  }
  render(<MemoryRouter initialEntries={['/instruct']}><Routes>
    <Route path="/instruct" element={<InstructApp api={api} />} />
    <Route path="/school/teacher/*" element={<Panel />} />
  </Routes></MemoryRouter>);
  const enrollment = async () => within(await screen.findByRole('list', { name: 'Art learners' }))
    .getByRole('link', { name: /Blair/ });
  fireEvent.click(await enrollment());
  fireEvent.click(screen.getByText('Back'));
  expect(await enrollment()).toBe(document.activeElement);
});

it.each(['teacher', 'teacher-next'].flatMap(base => [
  [base, ''], [base, '?participantId=a&studyDay=2026-12-19&day=2026-12-18&return=%2Fschool#work'],
]))('carries the dated learner selection through Tools to People from %s with query %s', async (base, suffix) => {
  const api = {
    checkAccess: async () => true,
    today: async () => ({ roster, studyDay }),
    person: vi.fn(async (id, day) => ({ ...detail(id, 'Selected learner'), studyDay: day })),
  };
  const initial = '/school/' + base + '/students/b/day/2026-12-20' + suffix;
  render(<MemoryRouter initialEntries={[initial]}><InstructApp api={api} SchoolWorkspace={() => null} /></MemoryRouter>);
  fireEvent.click(screen.getByRole('link', { name: 'Tools' }));
  const people = screen.getByRole('link', { name: 'People' });
  const url = new URL(people.href);
  expect(url.searchParams.getAll('participantId')).toEqual(['b']);
  expect(url.searchParams.getAll('studyDay')).toEqual(['2026-12-20']);
  if (suffix) {
    expect(url.searchParams.get('day')).toBe('2026-12-18');
    expect(url.searchParams.get('return')).toBe('/school');
    expect(url.hash).toBe('#work');
  }
  fireEvent.click(people);
  await screen.findByText('Selected learner');
  expect(api.person.mock.calls[0].slice(0, 2)).toEqual(['b', '2026-12-20']);
});

it.each([
  ['students/a/day', 'students/b/day'],
  ['operations?learner=a', 'operations?learner=b'],
  ['curriculum/art', 'curriculum/art/lessons/line'],
])('blocks the next panel until readmitted from %s to %s', async (start, end) => {
  const checkAccess = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(null);
  const shown = new Set();
  function Panel() {
    const navigate = useNavigate();
    const { pathname, search } = useLocation();
    shown.add(pathname + search);
    return <button onClick={() => navigate('/school/teacher/' + end)}>Next panel</button>;
  }
  render(<MemoryRouter initialEntries={['/school/teacher/' + start]}>
    <InstructApp api={{ checkAccess }} SchoolWorkspace={Panel} />
  </MemoryRouter>);
  fireEvent.click(await screen.findByText('Next panel'));
  expect(screen.getByText('Next panel').closest('[inert]')).not.toBeNull();
  await screen.findByText('Household administrator access required.');
  expect(screen.queryByText('Next panel')).toBeNull();
  expect([...shown]).toEqual(['/school/teacher/' + start]);
});

it('keeps the workspace mounted, and keys its panel, from one admitted record to the next', async () => {
  const mounted = vi.fn();
  const answers = [];
  const checkAccess = vi.fn(() => new Promise(resolve => answers.push(resolve)));
  function Panel({ panelKey }) {
    const navigate = useNavigate();
    const { pathname } = useLocation();
    useEffect(() => { mounted(); }, []);
    return <><p>{pathname} {panelKey}</p>
      <button onClick={() => navigate('/school/teacher/students/b/day')}>Second</button>
      <button onClick={() => navigate('/school/teacher/students/a/day')}>First</button></>;
  }
  render(<MemoryRouter initialEntries={['/school/teacher/students/a/day']}>
    <InstructApp api={{ checkAccess }} SchoolWorkspace={Panel} />
  </MemoryRouter>);
  const allow = index => act(async () => { answers[index](true); });
  await allow(0);
  screen.getByText('/school/teacher/students/a/day ["learner","a",null]');
  fireEvent.click(screen.getByText('Second'));
  screen.getByText(/students\/a\/day/);
  await allow(1);
  screen.getByText('/school/teacher/students/b/day ["learner","b",null]');
  // Going back asks again: the first answer does not admit a second visit.
  fireEvent.click(screen.getByText('First'));
  screen.getByText(/students\/b\/day/);
  await allow(2);
  screen.getByText(/students\/a\/day/);
  expect(mounted).toHaveBeenCalledTimes(1);
});

it('keeps same-learner repair drafts while stepping days', async () => {
  const checkAccess = vi.fn(async () => true);
  function Panel() {
    const navigate = useNavigate();
    return <><input aria-label="Draft" /><button onClick={() =>
      navigate('/school/teacher/students/a/day/2026-12-27?fold=operations&day=2026-12-20')}>Previous day</button></>;
  }
  render(<MemoryRouter initialEntries={['/school/teacher/students/a/operations?day=2026-12-20']}>
    <InstructApp api={{ checkAccess }} SchoolWorkspace={Panel} />
  </MemoryRouter>);
  fireEvent.change(await screen.findByLabelText('Draft'), { target: { value: 'Retain evidence' } });
  fireEvent.click(screen.getByText('Previous day'));
  expect(screen.getByLabelText('Draft').value).toBe('Retain evidence');
});

it.each([null, 'indeterminate', 'no_work_today'])('only totals a known week with other days in state %s', async state => {
  const week = Array.from({ length: 7 }, (_, i) => ({ day: '2026-12-' + (22 + i), state: i === 6 ? 'complete' : state }));
  const api = { today: async () => ({ roster, studyDay }), person: async id => ({ ...detail(id, 'Feedback'), week }) };
  render(<MemoryRouter><People api={api} /></MemoryRouter>);
  await screen.findByText('Feedback');
  expect(Boolean(screen.queryByText('1 of 1 study day'))).toBe(state === 'no_work_today');
});

it('opens each specialist fold on the selected day without losing the return or fragment', async () => {
  const api = { today: async () => ({ studyDay, roster }), person: async id => detail(id, 'Current') };
  const query = 'return=%2Fschool%3Fx%3D1&day=2026-11-11&section=work';
  render(<MemoryRouter initialEntries={['/instruct?view=people&' + query + '#review']}>
    <People api={api} participantId="a" studyDay={studyDay} />
  </MemoryRouter>);
  const links = within(await screen.findByRole('navigation', { name: 'School records for Alex' })).getAllByRole('link');
  const sections = ['reading', 'words', 'sentences', 'debriefs', 'coins', 'courses', 'history', 'reports', 'operations'];
  expect(links.map(link => link.getAttribute('href'))).toEqual(sections.map(section =>
    '/school/teacher/students/a/' + section + '?' + query + '&studyDay=' + studyDay + '#review'));
});
