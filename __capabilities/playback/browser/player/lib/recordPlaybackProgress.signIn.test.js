// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordPlaybackProgress } from './recordPlaybackProgress.js';

const mocks = vi.hoisted(() => ({ api: vi.fn(), log: vi.fn(), signIn: vi.fn() }));
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: mocks.api }));
vi.mock('../../../../../frontend/src/lib/phoneSignIn.js', () => ({ signPhoneIn: mocks.signIn }));
vi.mock('./playbackLogger.js', () => ({ playbackLog: mocks.log }));

const at = (seconds, assetId = 'plex:1') => ({ type: 'plex', assetId, seconds, percent: 5 });
const signedOut = Object.assign(new Error('HTTP 401'), { status: 401 });
const flush = () => new Promise((done) => { setTimeout(done, 0); });
let signedIn;

describe('a place reported while the phone is not signed in', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    const effort = new Promise((resolve) => { signedIn = resolve; });
    mocks.signIn.mockReturnValue(effort);
    mocks.api.mockRejectedValue(signedOut);
  });
  afterEach(() => { signedIn(false); });

  it('is kept, and only the last of each title goes out once the same person is signed in', async () => {
    void recordPlaybackProgress(at(20));
    void recordPlaybackProgress(at(9, 'plex:2'));
    void recordPlaybackProgress(at(30));
    await flush();
    mocks.api.mockReset().mockResolvedValue({});
    signedIn(true);
    await flush();
    expect(mocks.api.mock.calls.map(([, sent]) => [sent.assetId, sent.seconds])).toEqual([['plex:2', 9], ['plex:1', 30]]);
    expect(mocks.log).not.toHaveBeenCalled();
  });

  it('is not sent over a later one that was saved meanwhile', async () => {
    void recordPlaybackProgress(at(20));
    await flush();
    mocks.api.mockReset().mockResolvedValue({});
    await recordPlaybackProgress(at(40));
    signedIn(true);
    await flush();
    expect(mocks.api.mock.calls.map(([, sent]) => sent.seconds)).toEqual([40]);
  });

  it.each([['nobody is signed in in the end', () => signedIn(false)], ['this page does not wait for one', () => {}]])('%s: said in the log, not sent', async (what, settle) => {
    if (what.startsWith('this')) mocks.signIn.mockReturnValue(null);
    void recordPlaybackProgress(at(20));
    await flush();
    settle();
    await flush();
    expect(mocks.api).toHaveBeenCalledOnce();
    expect(mocks.log).toHaveBeenCalledOnce();
  });
});
