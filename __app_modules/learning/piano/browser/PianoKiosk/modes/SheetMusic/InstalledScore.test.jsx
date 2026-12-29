import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { xml as bytes, plan as planBytes, asset as score, practice, publicItem as item, scoreId as id } from '../../../../../../../tests/_fixtures/starter-library/syntheticScore.mjs';
import InstalledScore from './InstalledScore.jsx';
const api = vi.hoisted(() => vi.fn());
const text = vi.hoisted(() => vi.fn());
const playerRender = vi.hoisted(() => vi.fn());
vi.mock('../../../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: api, DaysideAPIText: text }));
vi.mock('./ScorePlayer.jsx', () => ({ default: ({score, onUnavailable}) => { playerRender(); return <div>Score: {score.id}; passage: {score.learnFile.segments[0].id}<button onClick={onUnavailable}>Invalidate engraving</button></div>; } }));
vi.mock('../../PianoEmpty.jsx', () => ({default:({message, onAction}) => <div>{message}<button onClick={onAction}>Try again</button></div>}));
vi.mock('../../Skeleton.jsx', () => ({SkeletonStage:() => <div>Loading</div>}));
const xml=bytes.toString();
const plan=planBytes.toString();
afterEach(() => {cleanup();api.mockReset();text.mockReset();playerRender.mockReset();vi.useRealTimers();});
it('opens score and practice with offline credit', async () => {
 api.mockResolvedValue(item); text.mockImplementation(async path => path.includes(score.id) ? xml : plan);
 render(<InstalledScore contentId={id}/>);
 expect(await screen.findByText(/passage: opening/)).toBeTruthy();
 expect(screen.getAllByText('Synthetic score author')).toBeTruthy();
});
it('closes on a wrong score digest', async () => {
 api.mockResolvedValue(item); text.mockImplementation(async path => path.includes(score.id) ? xml+'changed' : plan);
 render(<InstalledScore contentId={id}/>);
 expect(await screen.findByText('Could not load this score.')).toBeTruthy();
 expect(screen.queryByText(/passage: opening/)).toBeNull();
});
it('closes if withdrawn while loading', async () => {
 api.mockResolvedValueOnce(item).mockRejectedValueOnce(new Error('withdrawn')); text.mockImplementation(async path => path.includes(score.id) ? xml : plan);
 render(<InstalledScore contentId={id}/>);
 await waitFor(() => expect(screen.getByText('Could not load this score.')).toBeTruthy());
});

const http = status => Object.assign(new Error('HTTP ' + status), { status });
const serve = async path => path.includes(score.id) ? xml : plan;
const opened = () => screen.queryByText(/passage: opening/);
const closed = () => screen.queryByText('Could not load this score.');
const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(5000); });
const open = async () => {
 vi.useFakeTimers();
 api.mockResolvedValue(item); text.mockImplementation(serve);
 await act(async () => { render(<InstalledScore contentId={id}/>); });
 expect(opened()).toBeTruthy();
};

it('keeps an open score when a recheck gets no answer in time, ignores a late success and closes on a later refusal', async () => {
 await open();
 let finish;
 api.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
 await tick();
 const signal = api.mock.calls[2][3].signal;
 await tick();
 expect(signal.aborted).toBe(true);
 expect(opened()).toBeTruthy();
 await act(async () => { finish(item); await Promise.resolve(); });
 expect(api).toHaveBeenCalledTimes(3);
 expect(text).toHaveBeenCalledTimes(2);
 api.mockRejectedValueOnce(http(404));
 await tick();
 expect(api).toHaveBeenCalledTimes(4);
 expect(closed()).toBeTruthy();
 expect(opened()).toBeNull();
});

it.each([['no network', new TypeError('Failed to fetch')], ['a server error', http(503)], ['a restart page', http(502)]])(
 'keeps an open score through %s and checks again', async (_name, error) => {
 await open();
 api.mockRejectedValueOnce(error);
 await tick();
 expect(opened()).toBeTruthy();
 const calls = api.mock.calls.length;
 await tick();
 expect(api.mock.calls.length).toBeGreaterThan(calls);
 expect(opened()).toBeTruthy();
});

it.each([
 ['the item is gone', () => api.mockRejectedValueOnce(http(404))],
 ['the item is forbidden', () => api.mockRejectedValueOnce(http(403))],
 ['the score file is gone', () => text.mockRejectedValueOnce(http(404))],
 ['the edition changed', () => api.mockResolvedValue({ ...item, version: item.version + '-next' })],
 ['the score bytes changed', () => text.mockImplementation(async path => path.includes(score.id) ? xml + 'changed' : plan)],
 ['the plan is invalid', () => text.mockImplementation(async path => path.includes(score.id) ? xml : '{')],
])('closes an open score when %s, and stays closed', async (_name, refuse) => {
 await open();
 refuse();
 await tick();
 expect(closed()).toBeTruthy();
 const calls = api.mock.calls.length;
 await tick();
 expect(api).toHaveBeenCalledTimes(calls);
});

it.each([['no network', new TypeError('Failed to fetch')], ['a server error', http(503)]])(
 'shows no score when the first load meets %s', async (_name, error) => {
 api.mockRejectedValueOnce(error); text.mockImplementation(serve);
 render(<InstalledScore contentId={id}/>);
 expect(await screen.findByText('Could not load this score.')).toBeTruthy();
 expect(opened()).toBeNull();
});

it('shows no score when the first load gets no answer in time', async () => {
 vi.useFakeTimers();
 api.mockReturnValueOnce(new Promise(() => {}));
 await act(async () => { render(<InstalledScore contentId={id}/>); });
 await tick();
 expect(api.mock.calls[0][3].signal.aborted).toBe(true);
 expect(closed()).toBeTruthy();
});

it('aborts an outstanding read when the player unmounts', async () => {
 let finish;
 const held = new Promise(resolve => { finish = resolve; });
 api.mockReturnValueOnce(held);
 const { unmount } = render(<InstalledScore contentId={id}/>);
 const signal = api.mock.calls[0][3].signal;
 unmount();
 expect(signal.aborted).toBe(true);
 await act(async () => { finish(item); await Promise.resolve(); });
 expect(text).not.toHaveBeenCalled();
});

it('bounds a recheck even when an asset body never resolves', async () => {
 vi.useFakeTimers();
 api.mockResolvedValue(item);
 let requests = 0;
 text.mockImplementation(path => {
  requests += 1;
  if (requests === 3) return new Promise(() => {});
  return Promise.resolve(path.includes(score.id) ? xml : plan);
 });
 await act(async () => { render(<InstalledScore contentId={id}/>); });
 expect(screen.getByText(/passage: opening/)).toBeTruthy();
 await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
 const signal = text.mock.calls[2][1].signal;
 await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
 expect(signal.aborted).toBe(true);
 expect(screen.getByText(/passage: opening/)).toBeTruthy();
 await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
 expect(requests).toBeGreaterThan(4);
 expect(screen.getByText(/passage: opening/)).toBeTruthy();
 text.mockRejectedValueOnce(http(404));
 await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
 expect(screen.getByText('Could not load this score.')).toBeTruthy();
});

it('retry waits for a fresh check before remounting invalid practice', async () => {
 api.mockResolvedValueOnce(item).mockResolvedValueOnce(item).mockReturnValueOnce(new Promise(() => {}));
 text.mockImplementation(async path => path.includes(score.id) ? xml : plan);
 render(<InstalledScore contentId={id}/>);
 expect(await screen.findByText(/passage: opening/)).toBeTruthy();
 fireEvent.click(screen.getByRole('button', {name:'Invalidate engraving'}));
 expect(screen.getByText('Could not load this score.')).toBeTruthy();
 const count = playerRender.mock.calls.length;
 fireEvent.click(screen.getByRole('button', {name:'Try again'}));
 expect(screen.getByText('Loading')).toBeTruthy();
 expect(screen.queryByText(/passage: opening/)).toBeNull();
 expect(playerRender).toHaveBeenCalledTimes(count);
});
