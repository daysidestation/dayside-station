import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DaysideAPI } from '@/lib/api.mjs';
import { notifySessionChange, setSessionUser } from '@/lib/auth.js';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { LifeUserContext } from '../../hooks/useLifeUser.js';
import { VoiceMemo } from './VoiceMemo.jsx';

vi.mock('@/lib/api.mjs', async original => ({ ...await original(), DaysideAPI: vi.fn() }));

class LocalRecorder {
  static isTypeSupported(type) { return type === 'audio/mp4'; }
  start() { this.state = 'recording'; }
  requestData() { this.ondataavailable?.({ data: new Blob(['hello']) }); }
  stop() { this.state = 'inactive'; this.onstop?.(); }
}

const onMemo = vi.fn();
const stopTrack = vi.fn();
const mic = vi.fn();
const stream = { getTracks: () => [{ stop: stopTrack }] };
const revoke = vi.fn();
const button = name => screen.getByRole('button', { name });
const mayLeave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
const originalDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
beforeEach(() => {
  setSessionUser({ sub: 'reader' });
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => 'blob:local';
    static revokeObjectURL = revoke;
  });
  vi.stubGlobal('MediaRecorder', LocalRecorder);
  mic.mockResolvedValue(stream);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true, value: { getUserMedia: mic, enumerateDevices: async () => [] },
  });
});
afterEach(() => {
  if (originalDevices) Object.defineProperty(navigator, 'mediaDevices', originalDevices);
  else delete navigator.mediaDevices;
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  setSessionUser(null);
});

function mount(username = 'reader', featuresOff = []) {
  return render(<PublicAuthContext.Provider value={{ featuresOff }}>
    <LifeUserContext.Provider value={{ username }}><VoiceMemo onMemo={onMemo} /></LifeUserContext.Provider>
  </PublicAuthContext.Provider>);
}
async function record() {
  fireEvent.click(button('Record voice memo'));
  fireEvent.click(await screen.findByRole('button', { name: 'Stop recording' }));
  await screen.findByRole('link', { name: 'Download audio' });
}

it('keeps playback and download local, then requires separate consent to transcribe and add text', async () => {
  mount();
  expect(mic).not.toHaveBeenCalled();
  expect(mayLeave()).toBe(true);
  await record();
  expect(stopTrack).toHaveBeenCalledOnce();
  expect(screen.getByLabelText('Voice memo').getAttribute('src')).toBe('blob:local');
  expect(screen.getByRole('link').download).toBe('voice-memo.m4a');
  expect(mayLeave()).toBe(false);
  expect(DaysideAPI).not.toHaveBeenCalled();
  expect(screen.getByText(/OpenAI/)).toBeTruthy();
  expect(button('Add to sources').disabled).toBe(true);
  DaysideAPI.mockResolvedValue({ text: 'Train to Osla' });
  fireEvent.click(button('Transcribe'));
  const draft = await screen.findByDisplayValue('Train to Osla');
  expect(DaysideAPI).toHaveBeenCalledWith('api/v1/ai/transcribe',
    { audioBase64: 'aGVsbG8=' }, 'POST', { signal: expect.any(AbortSignal) });
  expect(onMemo).not.toHaveBeenCalled();
  fireEvent.change(draft, { target: { value: ' Train to Oslo ' } });
  fireEvent.click(button('Add to sources'));
  expect(onMemo).toHaveBeenCalledWith('Train to Oslo');
  expect(screen.getByRole('link')).toBeTruthy();
  fireEvent.click(button('Done'));
  expect(revoke).toHaveBeenCalledWith('blob:local');
  expect(mayLeave()).toBe(true);
});

it.each([
  { reason: 'another member', member: 'other' },
  { reason: 'AI disabled', featuresOff: [{ id: 'ai' }] },
  { reason: 'signed out', anonymous: true },
])(
  'allows manual text only for $reason', async ({ member, featuresOff, anonymous }) => {
    if (anonymous) setSessionUser(null);
    mount(member, featuresOff);
    await record();
    expect(screen.queryByText('Transcribe')).toBeNull();
    fireEvent.change(screen.getByLabelText('Voice memo text'), { target: { value: 'Local words' } });
    fireEvent.click(button('Add to sources'));
    expect(onMemo).toHaveBeenCalledWith('Local words');
    expect(DaysideAPI).not.toHaveBeenCalled();
  },
);

it('lets the writer cancel transcription and type without losing playback or having a late response overwrite edits', async () => {
  mount();
  await record();
  let respond;
  DaysideAPI.mockReturnValue(new Promise(resolve => { respond = resolve; }));
  fireEvent.click(button('Transcribe'));
  await waitFor(() => expect(DaysideAPI).toHaveBeenCalledOnce());
  fireEvent.click(button('Cancel transcription'));
  expect(DaysideAPI.mock.calls[0][3].signal.aborted).toBe(true);
  fireEvent.change(screen.getByLabelText('Voice memo text'), { target: { value: 'Edit' } });
  await act(async () => respond({ text: 'Late response' }));
  expect(screen.getByDisplayValue('Edit')).toBeTruthy();
  expect(screen.getByRole('link')).toBeTruthy();
});

it('does not expose provider errors or lose the local recording on a failed transcription', async () => {
  mount();
  await record();
  DaysideAPI.mockRejectedValue(new Error('sensitive detail'));
  fireEvent.click(button('Transcribe'));
  expect((await screen.findByRole('alert')).textContent).toMatch(/type the words/);
  expect(screen.queryByText(/sensitive detail/)).toBeNull();
  expect(screen.getByRole('link').getAttribute('href')).toBe('blob:local');
  fireEvent.click(button('Discard memo'));
  expect(mayLeave()).toBe(true);
});

it('withdraws the pending request and drops the audio on an account switch', async () => {
  mount();
  await record();
  let respond;
  DaysideAPI.mockReturnValue(new Promise(resolve => { respond = resolve; }));
  fireEvent.click(button('Transcribe'));
  await waitFor(() => expect(DaysideAPI).toHaveBeenCalledOnce());
  const { signal } = DaysideAPI.mock.calls[0][3];
  act(() => { setSessionUser({ sub: 'other' }); notifySessionChange(); });
  expect(signal.aborted).toBe(true);
  expect(revoke).toHaveBeenCalledWith('blob:local');
  await act(async () => respond({ text: 'private' }));
  expect(screen.queryByDisplayValue('private')).toBeNull();
  expect(onMemo).not.toHaveBeenCalled();
});

it('releases a microphone granted after cancel', async () => {
  let grant;
  mic.mockReturnValue(new Promise(resolve => { grant = resolve; }));
  mount();
  fireEvent.click(button('Record voice memo'));
  await waitFor(() => expect(mic).toHaveBeenCalledOnce());
  fireEvent.click(button('Cancel'));
  await act(async () => grant(stream));
  expect(stopTrack).toHaveBeenCalledOnce();
  expect(mayLeave()).toBe(true);
  expect(DaysideAPI).not.toHaveBeenCalled();
});

it('does not request microphone permission without a supported recorder', () => {
  vi.stubGlobal('MediaRecorder', undefined);
  mount();
  expect(button('Record voice memo').disabled).toBe(true);
  expect(mic).not.toHaveBeenCalled();
});
