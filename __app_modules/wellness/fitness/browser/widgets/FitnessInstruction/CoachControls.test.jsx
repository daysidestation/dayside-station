import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../context/FitnessContext.jsx', () => ({ useFitnessSelector: () => null }));
vi.mock('../../player/hooks/useGovernanceAudioDuck.js', () => ({ playCueOnce: vi.fn() }));
const player = vi.hoisted(() => vi.fn(() => null));
vi.mock('../../../../../media/media-library/browser/playback.mjs', () => ({ Player: player }));

const plan = { id: 'squats', title: 'Squats', groups: [{ rounds: 1, exercises: [
  { slug: 'squat', sets: 3, reps: 8, restSeconds: 30 },
] }] };

it('counts student work once', async () => {
  const { createFitnessInstruction } = await import('../../../server/composition/instruction.mjs');
  const { default: CoachControls } = await import('./CoachControls.jsx');
  const workoutWrites = [];
  let now = 1780000000000;
  const provider = createFitnessInstruction({
    householdId: 'home', clock: () => now, exerciseLibrary: { getExercise: () => ({ name: 'Squat' }) },
    workoutRepository: { list: () => [plan], get: () => plan },
    loadFitnessConfig: () => ({ content: { music_playlists: [{ id: '11', name: 'Calm' }] } }),
    sessionStore: { readCoached: () => workoutWrites[0], saveCoached: value => workoutWrites.push(value) },
  });
  const { owner, id, revision } = (await provider.library())[0];
  const config = { material: { owner, id, revision } };
  const snapshot = { config, assignmentId: 'week:one', sessionId: 'live', slotId: 'set', stepKey: 'first',
    activityRevision: 1, ...await provider.preflight(config) };
  const actors = { participantId: 'sam', actorId: 'adult', endpointId: 'screen' };
  const handle = await provider.open(snapshot, actors);
  let last, n = 0;
  async function send(action, input) {
    const command = { action, input, idempotencyKey: 'live:' + ++n, expectedRevision: last?.revision,
      current: () => true, authorized: async () => true };
    last = await provider.dispatch(handle, command);
    expect(last.status).toBe('accepted');
    Object.assign(snapshot, { providerRevision: last.revision, resumeRef: last.resumeRef });
    return command;
  }
  await send('start');
  await send('repeat');
  const demoCredit = workoutWrites.length;
  const direct = vi.fn();
  const view = () => provider.project(snapshot, actors);
  const ui = render(<CoachControls view={await view()} direct={direct} />);
  const unauthorizedReadings = screen.queryAllByText(/bpm/i);
  for (let index = 0; index < 3; index++) {
    ui.rerender(<CoachControls view={await view()} direct={direct} />);
    fireEvent.click(screen.getByRole('button', { name: 'Log set' }));
    const command = await send('activity', direct.mock.lastCall[0]);
    if (index === 2) {
      expect(await provider.dispatch(handle, command)).toEqual(last);
      break;
    }
    now += 3000;
    await send('activity', { type: 'pause' });
    now += 60000;
    await send('activity', { type: 'playlist', id: '11' });
    await send('activity', { type: 'resume' });
    expect((await view()).remainingMs).toBe(27000);
    now += 27000;
  }
  const workSets = workoutWrites[0].strength.runs[0].workSets;
  expect(workSets.map(set => set.reps)).toEqual([8, 8, 8]);
  expect(demoCredit).toBe(0);
  expect(workSets).toHaveLength(3);
  expect(workoutWrites).toHaveLength(1);
  expect(unauthorizedReadings).toEqual([]);
  ui.unmount();
});

it('advances rest on the real wall clock and can change the actual auxiliary music queue', async () => {
  const { default: CoachControls } = await import('./CoachControls.jsx');
  const start = Date.now();
  const view = { title: 'Warm up', step: { kind: 'rest', index: 1 }, count: 1, total: 3, remainingMs: 1000,
    playlist: '11', playlists: [{ id: '11', title: 'Calm' }, { id: '12', title: 'Active' }], duck: false };
  const refresh = vi.fn();
  const direct = vi.fn();
  const ui = render(<CoachControls {...{ view, refresh, direct }} />);
  expect(player.mock.lastCall[0]).toMatchObject({ auxiliary: true, queue: { contentId: 'plex:11' } });
  fireEvent.change(ui.getByLabelText('Playlist'), { target: { value: '12' } });
  expect(direct).toHaveBeenCalledWith({ type: 'playlist', id: '12' });
  ui.rerender(<CoachControls {...{ refresh, direct }} view={{ ...view, playlist: '12', duck: true }} />);
  expect(player.mock.lastCall[0]).toMatchObject({ queue: { contentId: 'plex:12' }, play: { volume: 0.08 } });
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce(), { timeout: 2200 });
  expect(Date.now() - start).toBeGreaterThanOrEqual(1000);
  ui.rerender(<CoachControls {...{ refresh, direct }} view={{ ...view, step: { index: 2, kind: 'work', reps: 8, slug: 'squat' } }} />);
  expect(ui.getByRole('button', { name: 'Log set' })).toBeTruthy();
});

it('offers a revocable, separate participant consent and displays a video confirmation without set credit', async () => {
  const { default: CoachControls } = await import('./CoachControls.jsx');
  const contribute = vi.fn();
  const view = { title: 'Complete video', video: true, canShare: true, saved: true };
  const ui = render(<CoachControls {...{ view, contribute }} />);
  expect(ui.getByText('Video workout saved in Fitness')).toBeTruthy();
  expect(ui.queryByText(/of .* sets/)).toBeNull();
  fireEvent.click(ui.getByText('Share my pulse'));
  fireEvent.change(ui.getByLabelText('My pulse (bpm)'), { target: { value: '123' } });
  const share = ui.getByRole('button', { name: 'Share pulse' });
  expect(share.disabled).toBe(true);
  expect(contribute).not.toHaveBeenCalled();
  fireEvent.click(ui.getByLabelText('I agree to share this reading'));
  fireEvent.click(share);
  expect(contribute).toHaveBeenCalledWith({ consent: true, pulse: 123 });
  expect(ui.getByRole('button', { name: 'Stop sharing pulse' })).toBeTruthy();
  ui.rerender(<CoachControls view={{ ...view, sharing: true }} contribute={contribute} />);
  fireEvent.click(ui.getByRole('button', { name: 'Stop sharing pulse' }));
  expect(contribute.mock.lastCall).toEqual([{ consent: false }, { withdraw: true }]);
});

it('clears, edits and reloads all three prescription fields without changing the source workout', async () => {
  const { useState } = await import('react');
  const { CoachBuilder } = await import('./WorkoutBuilder.jsx');
  const { readWorkout } = await import('../../../shared/coaching.mjs');
  const source = 'a'.repeat(64);
  const original = { owner: 'fitness', id: 'squats', revision: source + ':3:8:30:' };
  const library = async () => ({ materials: [{ ...original, title: 'Squats' }] });
  let saved;
  function Editor({ initial }) {
    const [material, setMaterial] = useState(initial);
    return <CoachBuilder {...{ material, library }} change={next => {
      saved = JSON.stringify(next);
      setMaterial(next);
    }} />;
  }
  const ui = render(<Editor initial={original} />);
  const fields = [['Sets', '12'], ['Reps', '15'], ['Rest (seconds)', '75']];
  for (const [label, value] of fields) {
    const input = await ui.findByLabelText(label);
    fireEvent.change(input, { target: { value: '' } });
    expect(input.value).toBe('');
    for (const digit of value) fireEvent.change(input, { target: { value: input.value + digit } });
    fireEvent.blur(input);
    expect(input.value).toBe(value);
  }
  expect(readWorkout(JSON.parse(saved))).toMatchObject({ source, sets: 12, reps: 15, restSeconds: 75 });
  expect(original.revision).toBe(source + ':3:8:30:');
  ui.unmount();
  const reload = render(<Editor initial={JSON.parse(saved)} />);
  for (const [label, value] of fields) expect((await reload.findByLabelText(label)).value).toBe(value);
});

it('ducks and restores the bound playlist across track changes and releases it on pause', async () => {
  const { default: CoachControls } = await import('./CoachControls.jsx');
  const view = { title: 'Warm up', step: { index: 0, kind: 'work', reps: 8, slug: 'squat' }, count: 0, total: 3,
    playlist: '11', playlists: [{ id: '11', title: 'Calm' }], duck: false };
  const { FitnessTestMix } = await import('../../audio/fitnessMixTestKit.jsx');
  const { controlledContent } = await import('../../../../../../__capabilities/audio-mix/browser/public.js');
  const props = { view, direct: vi.fn() };
  const ui = render(<CoachControls {...props} />, {
    wrapper: ({ children }) => <FitnessTestMix defaults={{ master: 100, music: 100 }}>{children}</FitnessTestMix>,
  });
  const track = document.createElement('audio');
  ui.container.append(track);
  player.mock.lastCall[0].onMediaRef(track);
  expect(controlledContent('music')?.assetId).toBe('playlist:11');
  expect(track.volume).toBeCloseTo(0.35);
  ui.rerender(<CoachControls {...props} presenting />);
  expect(track.volume).toBeCloseTo(0.08);
  const next = document.createElement('audio');
  ui.container.append(next);
  player.mock.lastCall[0].onMediaRef(next);
  expect(next.volume).toBeCloseTo(0.08);
  ui.rerender(<CoachControls {...props} />);
  expect(next.volume).toBeCloseTo(0.35);
  expect(track.volume).toBeCloseTo(0.08);
  next.volume = 1;
  next.dispatchEvent(new Event('volumechange'));
  expect(next.volume).toBeCloseTo(0.35);
  ui.rerender(<CoachControls {...props} paused />);
  expect(controlledContent('music')).toBeNull();
  next.volume = 1;
  next.dispatchEvent(new Event('volumechange'));
  expect(next.volume).toBe(1);
  ui.unmount();
});
