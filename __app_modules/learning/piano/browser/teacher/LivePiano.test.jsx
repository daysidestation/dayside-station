// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import LivePiano from './LivePiano.jsx';
import PreparePiano from './PreparePiano.jsx';
import { createPianoProvider } from '../instruction.mjs';

vi.mock('../../../../../__capabilities/music-notation/browser/renderers/MusicXmlRenderer.jsx', () => ({
  MusicXmlRenderer: ({ musicXml }) => <div>Engraved {musicXml.match(/<measure /g).length} bars</div>,
}));

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { vi.unstubAllGlobals(); });

it('isolates teacher input', async () => {
  const { lessonInput } = await import('./lessonInput.mjs');
  const sound = vi.fn();
  const input = lessonInput({ sound, passage: '12-24' });
  input.bind('student', 'first');
  input.bind('teacher', 'second');
  input.note('first', 60, 77);
  input.note('first', 60, 0);
  input.stage('demo');
  input.note('second', 64, 88);
  expect(input.held()).toEqual([64]);
  input.disconnect('second');
  const heldAfterDisconnect = input.held();
  input.stage('playback');
  input.note('playback', 67, 77);
  input.stage('practice');
  input.note('second', 71, 99);
  const creditedNotes = input.notes();
  const activePassage = input.passage;
  expect(creditedNotes.map(n => n.source)).toEqual(['student']);
  expect(heldAfterDisconnect).toHaveLength(0);
  expect(activePassage).toBe('12-24');
  expect(sound).toHaveBeenCalledWith(64, 0);
  expect(input.held()).toEqual([]);
});

it('binds distinct keyboards only on request and releases them on local takeover', async () => {
  const student = { id: 'first', name: 'Keyboard one' };
  const teacher = { id: 'second', name: 'Keyboard two' };
  const access = { inputs: new Map([[student.id, student], [teacher.id, teacher]]) };
  const requestMIDIAccess = vi.fn(async () => access);
  Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: requestMIDIAccess });
  const direct = vi.fn();
  const lesson = (stage, active = true) => <MantineProvider>
    <LivePiano view={{ title: 'C major scale', scale: 'C', tempo: 80, attempts: 0, stage }} direct={active ? direct : undefined} />
  </MantineProvider>;
  const { rerender } = render(lesson('practice'));
  expect(requestMIDIAccess).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Connect keyboards'));
  fireEvent.change(await screen.findByLabelText('Student keyboard'), { target: { value: student.id } });
  fireEvent.change(screen.getByLabelText('Teacher keyboard'), { target: { value: teacher.id } });
  const note = (port, midi) => act(() => port.onmidimessage({ data: [144, midi, 80] }));
  note(teacher, 65);
  note(student, 60);
  rerender(lesson('demo'));
  note(teacher, 64);
  expect(screen.getByText(/Playing E4/)).toBeTruthy();
  act(() => { teacher.state = 'disconnected'; access.onstatechange(); });
  expect(screen.getByText(/Keys released/)).toBeTruthy();
  rerender(lesson('practice'));
  fireEvent.click(screen.getByText('Check attempt'));
  expect(direct).toHaveBeenCalledWith({ type: 'check', notes: [{ midi: 60, source: 'student' }] });
  rerender(lesson('practice', false));
  expect(screen.queryByText('Demonstrate')).toBeNull();
  expect(access.onstatechange).toBeNull();
  expect(student.onmidimessage).toBeNull();
  delete navigator.requestMIDIAccess;
});

it('prepares and engraves only the chosen bars through the scoped score service', async () => {
  const id = 'files:docs/sheet-music/studies/sample.musicxml';
  const revision = 'a'.repeat(64);
  const xml = '<score-partwise><part id="one">' + Array.from({ length: 24 }, (_, i) =>
    '<measure number="' + (i + 1) + '"><note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration></note></measure>'
  ).join('') + '</part></score-partwise>';
  const fetch = vi.fn(async url => Response.json(url.includes('?') ? { id, xml, revision } :
    { folders: ['studies'], scores: [{ id, title: 'Study' }] }));
  vi.stubGlobal('fetch', fetch);
  const provider = createPianoProvider({ passage: true });
  const change = vi.fn();
  render(<MantineProvider><PreparePiano initial={provider.initial} change={change} /></MantineProvider>);
  await screen.findByText('Study');
  fireEvent.change(screen.getByLabelText('Sheet music'), { target: { value: id } });
  fireEvent.change(await screen.findByLabelText('Last bar'), { target: { value: '24' } });
  fireEvent.change(screen.getByLabelText('First bar'), { target: { value: '12' } });
  expect(screen.getByText('Engraved 13 bars')).toBeTruthy();
  fireEvent.click(screen.getByText('Use bars 12-24'));
  await waitFor(() => expect(change).toHaveBeenLastCalledWith({ owner: 'piano', id, revision: revision + ':12-24' }));
  expect(fetch.mock.calls.every(([url]) => url.startsWith('/api/v1/instruct/scores'))).toBe(true);
});

it('keeps a long attributed passage below the private socket limit', () => {
  const direct = vi.fn();
  const provider = createPianoProvider({ passage: true });
  const handle = provider.open({ sessionId: 'live', slotId: 'score' }, { direct });
  const notes = Array.from({ length: 256 }, () => ({ source: 'student', midi: 100 }));
  provider.dispatch(handle, { type: 'check', notes });
  expect(direct.mock.calls[0][1]).toMatchObject({ type: 'check', source: 'student' });
  expect(JSON.stringify(direct.mock.calls[0]).length).toBeLessThan(3500);
  notes[0].source = 'teacher';
  provider.dispatch(handle, { type: 'check', notes });
  expect(direct).toHaveBeenCalledOnce();
});

it('plays through each downbeat when a passage changes meter and divisions', async () => {
  const id = 'files:docs/sheet-music/studies/sample.musicxml';
  const revision = 'a'.repeat(64);
  const bar = (n, beats, ticks) => '<measure number="' + n + '"><attributes><divisions>' + ticks +
    '</divisions><time><beats>' + beats + '</beats><beat-type>4</beat-type></time></attributes>' +
    ('<note><pitch><step>C</step><octave>4</octave></pitch><duration>' + ticks + '</duration></note>').repeat(beats) + '</measure>';
  const xml = '<score-partwise><part id="one">' + bar(1, 3, 1) + bar(2, 4, 2) + bar(3, 4, 2) + '</part></score-partwise>';
  vi.stubGlobal('fetch', async () => Response.json({ id, revision, xml }));
  const lesson = stage => <MantineProvider><LivePiano view={{ id, revision, passage: '1-3', stage, attempts: 0, tempo: 60 }}
    direct={vi.fn()} /></MantineProvider>;
  const { rerender } = render(lesson('practice'));
  await screen.findByText('Engraved 3 bars');
  vi.useFakeTimers();
  try {
    rerender(lesson('playback'));
    act(() => vi.advanceTimersByTime(10899));
    expect(screen.queryByText(/Example finished/)).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByText(/Example finished/)).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

it('resumes unsubmitted notes after reconnect but does not carry them to a new take', () => {
  const draft = { current: null };
  const view = { title: 'Practice', scale: 'C', tempo: 80, attempts: 0, stage: 'practice' };
  const lesson = take => <MantineProvider>
    <LivePiano view={{ ...view, take }} draft={draft} draftKey="session" direct={vi.fn()} />
  </MantineProvider>;
  const first = render(lesson(1));
  fireEvent.click(screen.getByText('C4'));
  first.unmount();
  const resumed = render(lesson(1));
  expect(screen.getByText(/1 student notes/)).toBeTruthy();
  resumed.unmount();
  render(lesson(2));
  expect(screen.getByText(/0 student notes/)).toBeTruthy();
});

it('can resume saved demo stages while a shared demonstration uses the room handoff', () => {
  const view = { title: 'C major scale', scale: 'C', tempo: 80, attempts: 0, stage: 'demo' };
  const direct = vi.fn();
  const lesson = teaching => <MantineProvider>
    <LivePiano view={view} direct={direct} teaching={teaching} />
  </MantineProvider>;
  const { rerender } = render(lesson());
  fireEvent.click(screen.getByText('Resume practice'));
  expect(direct).toHaveBeenCalledWith({ type: 'practice' });
  rerender(lesson({ turn: 'demonstrator' }));
  expect(screen.queryByText('Resume practice')).toBeNull();
});
