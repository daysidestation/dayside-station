/**
 * The `stage` command end to end in the page: off the wire, through the kiosk's one
 * receiver, to what is on screen and the ack the server waits for.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  api: null, kiosk: 'piano-tab', midi: null, notes: null, song: null, songMounts: 0, scoreMounts: [], goHome: null, awake: new Map(), scoreLoad: null, asRendered: [], midiListeners: new Set(),
}));
vi.mock('../../../../frontend/src/lib/api.mjs', () => ({
  DaysideMediaPath: (path) => path,
  DaysideAPIText: async () => '',
  DaysideAPI: (...args) => h.api(...args),
}));
vi.mock('../../../../frontend/src/lib/logging/Logger.js', async (original) => {
  const log = { info() {}, warn() {}, error() {}, debug() {}, sampled() {}, startDiagnostics() {}, stopDiagnostics() {} };
  log.child = () => log;
  return { ...(await original()), default: () => log, configure: () => {} };
});
vi.mock('./PianoKiosk/kioskDeviceIdentity.js', () => ({ get KIOSK_DEVICE_ID() { return h.kiosk; }, readKioskDeviceId: () => h.kiosk, kioskStationName: () => null }));
vi.mock('./PianoKiosk/PianoMidiContext.jsx', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (listener) => { h.midiListeners.add(listener); return () => h.midiListeners.delete(listener); };
  return {
    PianoMidiProvider: ({ children }) => children,
    usePianoMidi: () => useSyncExternalStore(subscribe, () => h.midi),
    usePianoMidiNotes: () => h.notes,
    usePianoAnswerKeys: () => h.notes.activeNotes,
  };
});
// Three hours of a whole kiosk is a slow thing to simulate; the length itself is asserted below.
vi.mock('./PianoKiosk/stage/stageState.js', async (original) => ({ ...(await original()), STAGE_HOLD_MS: 20 * 60_000 }));
vi.mock('./PianoKiosk/useMashWatch.js', () => ({ useMashWatch: ({ goHome }) => { h.goHome = goHome; return { toast: null }; } }));
vi.mock('./PianoKiosk/usePianoScreensaverHooks.js', async (original) => ({
  ...(await original()),
  useKeepScreenAwake: (reason, active) => { h.awake.set(reason, active); },
}));
vi.mock('./PianoKiosk/modes/Singalong/SingalongPlayer.jsx', async () => {
  const { useEffect } = await import('react');
  const { usePianoUser } = await import('./PianoKiosk/PianoUserContext.jsx');
  return { default: function FakeSong(props) {
    h.song = props;
    h.asRendered.push(['song', props.lecture.contentId, usePianoUser().currentUser]);
    useEffect(() => { h.songMounts += 1; }, []);
    return <div data-testid="song">{props.lecture.title}</div>;
  } };
});
vi.mock('./PianoKiosk/modes/SheetMusic/SheetMusic.jsx', async () => {
  const { useEffect } = await import('react');
  const { usePianoUser } = await import('./PianoKiosk/PianoUserContext.jsx');
  const router = await import('react-router-dom');
  return { SheetMusic: function FakeScore({ onLoad }) {
    const { currentUser } = usePianoUser();
    const { pathname, search } = router.useLocation();
    h.asRendered.push(['score', new URLSearchParams(search).get('stage'), currentUser]);
    useEffect(() => { if (h.scoreLoad !== null) onLoad?.(h.scoreLoad); }, [onLoad]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- what it saw as it mounted is the point
    useEffect(() => { h.scoreMounts.push({ currentUser, pathname, play: new URLSearchParams(search).get('play') }); }, []);
    return <div data-testid="score" />;
  } };
});

import { wsService } from '../../../../frontend/src/services/WebSocketService.js';
import { buildCommandEnvelope } from '@shared-contracts/media/envelopes.mjs';
import { SCREEN_COMMAND_TOPIC } from '@shared-contracts/media/topics.mjs';
import { KARAOKE_SCHOOL_MESSAGE } from './PianoKiosk/useKaraokeSchoolAccess.js';
import PianoApp from './PianoApp.jsx';

const DEVICE = 'piano-tab';
const USERS = [{ id: 'test-learner', name: 'Robin', schoolLearner: true }, { id: 'test-learner-2', name: 'Wren' }, { id: 'test-parent', name: 'Pat', schoolLearner: false }];
const SONG = { action: 'karaoke', userId: 'test-parent', contentId: 'plex:11', title: 'A carol' };
const SCORE = { action: 'score', userId: 'test-learner-2', contentId: 'files:docs/sheet-music/a.musicxml', play: 'perform' };

let send; let server; let where; let go; let view;
const acks = () => send.mock.calls.map(([frame]) => frame).filter((frame) => frame?.topic === 'device-ack');
const ackOf = (id) => acks().filter((ack) => ack.commandId === id);
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
let n = 0;
async function stage(params, { settleMs = 50 } = {}) {
  const commandId = `c${++n}`;
  act(() => {
    wsService._dispatch({ timestamp: Date.now(), ...buildCommandEnvelope({ targetDevice: DEVICE, command: 'stage', commandId, params }), topic: SCREEN_COMMAND_TOPIC(DEVICE) });
  });
  if (settleMs) await settle(settleMs);
  return commandId;
}
const speaker = (on) => act(() => { h.midi = { ...h.midi, speakerConnected: on }; h.midiListeners.forEach((listener) => listener()); });
function Where() { where = useLocation(); go = useNavigate(); return null; }
async function kiosk(path = '/piano') {
  view = render(
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/piano/*" element={<><PianoApp /><Where /></>} /></Routes>
    </MemoryRouter>,
  );
  await settle(100);
}
const askedPhone = () => server.calls.filter((c) => c.path === 'api/v1/state-gates/parent-unlock/phone' && c.method === 'POST');

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-24T18:00:00Z') });
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem('piano:user:default', 'test-learner');
  Object.assign(h, {
    kiosk: DEVICE, song: null, songMounts: 0, scoreMounts: [], goHome: null, scoreLoad: true, asRendered: [],
    midi: { speakerConnected: true, outputConnected: true, sendPanic: vi.fn(), subscribe: () => () => {}, sendControlChange: () => false },
    notes: { activeNotes: new Map(), noteHistory: [] },
  });
  h.awake.clear();
  server = { calls: [], users: USERS, karaoke: 'granted', unlock: null, phone: { ok: true, requestId: 'ask-1' }, answer: 'pending', stall: false };
  h.api = vi.fn(async (path, body, method) => {
    server.calls.push({ path, body, method });
    if (path === 'api/v1/piano/display-config') {
      return { parsed: { screensaver: { deviceId: DEVICE, timeoutMinutes: 0 }, whoIsPlayingMinutes: 2, inactivityMinutes: 10 } };
    }
    if (path === 'api/v1/piano/users') return { users: server.users };
    if (path.startsWith('api/v1/entitlements')) {
      if (server.stall) return new Promise(() => {});
      const query = new URLSearchParams(path.split('?')[1]);
      if (query.get('capabilityId') === 'piano.parent-karaoke') {
        return { items: server.unlock ? [{ capabilityId: 'piano.parent-karaoke', subject: { id: query.get('subjectId') }, period: { id: query.get('periodId') }, decision: 'granted', basisState: 'satisfied', degraded: false }] : [] };
      }
      const now = Date.now();
      return { items: [{
        capabilityId: 'piano.karaoke', subject: { kind: 'learner', id: 'test-learner' }, degraded: false,
        period: { kind: 'interval', id: 'school-day:2026-12-24', startsAt: now - 1000, endsAt: now + 6 * 3600_000 },
        decision: server.karaoke, basisState: server.karaoke === 'granted' ? 'satisfied' : 'unsatisfied', validFrom: now - 1000, reasons: [],
      }] };
    }
    if (path === 'api/v1/state-gates/parent-unlock/phone') return server.phone;
    if (path.startsWith('api/v1/state-gates/parent-unlock/phone/')) return { state: server.answer };
    if (path.startsWith('api/v1/state-gates/parent-unlock?')) {
      return { parents: ['test-parent'], idleMs: 300_000, lockedOutForMs: 0, phones: {}, unlock: server.unlock };
    }
    return { ok: true, takes: [], items: [], parsed: {} };
  });
  vi.spyOn(wsService, 'connect').mockImplementation(() => {});
  send = vi.spyOn(wsService, 'send').mockImplementation(() => true);
});
afterEach(() => { view?.unmount(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('cards', () => {
  it('rest: the resting card with its title, one ok ack, and no kiosk header', async () => {
    await kiosk();
    const id = await stage({ action: 'rest', title: 'Christmas Eve' });
    expect(where.pathname).toBe('/piano/stage');
    expect(screen.getByTestId('stage-rest').textContent).toContain('Christmas Eve');
    expect(document.querySelector('.piano-chrome')).toBeNull();
    expect(ackOf(id)).toEqual([expect.objectContaining({ ok: true })]);
    expect(h.midi.sendPanic).toHaveBeenCalled();
  });

  it('up-next and applause name the person with their real picture, and leave the profile alone', async () => {
    await kiosk();
    const next = await stage({ action: 'up-next', userId: 'test-learner-2', piece: 'Jingle Bells' });
    expect(screen.getByTestId('stage-up-next').textContent).toMatch(/Up next.*Wren.*Jingle Bells/);
    expect(screen.getByAltText('Wren').getAttribute('src')).toContain('/users/test-learner-2');
    const applause = await stage({ action: 'applause', userId: 'test-learner-2' });
    expect(screen.getByTestId('stage-applause').textContent).toContain('Bravo, Wren!');
    expect([ackOf(next)[0].ok, ackOf(applause)[0].ok]).toEqual([true, true]);
    expect(localStorage.getItem('piano:user:default')).toBe('test-learner');
  });

  it('the same card twice mounts again', async () => {
    await kiosk();
    await stage({ action: 'applause', userId: 'test-learner' });
    const first = screen.getByTestId('stage-applause');
    await stage({ action: 'applause', userId: 'test-learner' });
    expect(screen.getByTestId('stage-applause')).not.toBe(first);
  });

  it('a reload of the stage shows the resting card, and leaving it by hand forgets what was on it', async () => {
    await kiosk('/piano/stage');
    expect(screen.getByTestId('stage-rest')).toBeTruthy();
    await stage({ action: 'applause', userId: 'test-learner' });
    fireEvent.click(screen.getByRole('button', { name: 'Piano menu' }));
    await settle(10);
    expect(where.pathname).toBe('/piano');
    act(() => go('/piano/stage'));
    expect(screen.getByTestId('stage-rest')).toBeTruthy();
  });
});

const reload = async (path) => { view.unmount(); await kiosk(path); };

describe('the title of the show', () => {
  it('stays on the resting card after a song, a score and a reload, without being sent again', async () => {
    await kiosk();
    const title = () => screen.getByTestId('stage-rest').textContent;
    await stage({ action: 'rest', title: 'Christmas Eve' });
    await stage(SONG);
    act(() => h.song.onBack());
    expect(title()).toBe('Christmas Eve');
    await stage(SCORE);
    act(() => go(-1));
    await settle(10);
    expect(title()).toBe('Christmas Eve');
    await stage({ action: 'rest' });
    expect(title()).toBe('Christmas Eve');
    await reload('/piano/stage');
    expect(title()).toBe('Christmas Eve');
  });
});

describe('who answers', () => {
  it('a page going away answers what it still owes', async () => {
    server.users = [];
    await kiosk();
    const id = await stage({ action: 'applause', userId: 'test-learner' });
    view.unmount();
    await settle(10);
    expect(ackOf(id)).toEqual([expect.objectContaining({ ok: false, code: 'STAGE_NOT_APPLIED' })]);
  });

  it.each([['another page', null], ['another tablet', 'other-tab']])('%s ignores the command and never acks', async (_name, id) => {
    h.kiosk = id;
    await kiosk();
    await stage({ action: 'rest' }, { settleMs: 6000 });
    expect(where.pathname).toBe('/piano');
    expect(acks()).toEqual([]);
  });

  it('an unknown person: UNKNOWN_USER, and nothing changes', async () => {
    await kiosk();
    const id = await stage({ ...SCORE, userId: 'nobody' });
    expect(ackOf(id)).toEqual([expect.objectContaining({ ok: false, code: 'UNKNOWN_USER' })]);
    expect(where.pathname).toBe('/piano');
    expect(h.midi.sendPanic).not.toHaveBeenCalled();
  });

  it('a piece this page cannot open: UNSUPPORTED_CONTENT', async () => {
    await kiosk();
    const id = await stage({ ...SCORE, contentId: '1234' });
    expect(ackOf(id)[0]).toMatchObject({ ok: false, code: 'UNSUPPORTED_CONTENT' });
  });

  it('people who never load: STAGE_NOT_APPLIED before the server gives up; a newer command answers the older one at once', async () => {
    server.users = [];
    await kiosk();
    const older = await stage({ action: 'applause', userId: 'test-learner' });
    expect(ackOf(older)).toEqual([]);
    const newer = await stage({ action: 'up-next', userId: 'test-learner' });
    expect(ackOf(older)).toEqual([expect.objectContaining({ ok: false, code: 'STAGE_NOT_APPLIED' })]);
    await settle(3900);
    expect(ackOf(newer)).toEqual([expect.objectContaining({ ok: false, code: 'STAGE_NOT_APPLIED' })]);
  });
});

describe('scores', () => {
  it('mounts in Perform as the child, and the same score twice starts over', async () => {
    await kiosk();
    const first = await stage(SCORE);
    const second = await stage(SCORE);
    expect([ackOf(first)[0].ok, ackOf(second)[0].ok]).toEqual([true, true]);
    expect(h.scoreMounts).toEqual([1, 2].map(() => ({ currentUser: 'test-learner-2', pathname: '/piano/sheetmusic/view/files:docs/sheet-music/a.musicxml', play: 'perform' })));
  });

  it('answers only when the music has loaded: a failure at once, a slow one before the server gives up', async () => {
    await kiosk();
    h.scoreLoad = false;
    const failed = await stage(SCORE);
    expect(ackOf(failed)).toEqual([expect.objectContaining({ ok: false, code: 'SCORE_NOT_LOADED', error: 'The music could not be loaded. Tap Open music again.' })]);
    h.scoreLoad = null;
    const slow = await stage(SCORE);
    expect(ackOf(slow)).toEqual([]);
    await settle(3900);
    expect(ackOf(slow)[0]).toMatchObject({ ok: false, code: 'STAGE_NOT_APPLIED' });
  });

  it('no score or song is ever drawn as the next person', async () => {
    await kiosk();
    await stage(SCORE);
    await stage({ ...SCORE, userId: 'test-learner' });
    await stage(SONG);
    await stage(SCORE);
    const drawnAs = new Map();
    for (const [kind, id, user] of h.asRendered) {
      const key = `${kind}:${id}`;
      drawnAs.set(key, (drawnAs.get(key) ?? new Set()).add(user));
    }
    expect([...drawnAs.values()].map((users) => [...users])).toEqual([['test-learner-2'], ['test-learner'], ['test-parent'], ['test-learner-2']]);
  });

  it('Back from the card after a score does not replay that score', async () => {
    await kiosk();
    await stage({ action: 'rest' });
    await stage(SCORE);
    await stage({ action: 'applause', userId: 'test-learner-2' });
    act(() => go(-1));
    await settle(10);
    expect(where.pathname).toBe('/piano/stage');
    expect(h.scoreMounts).toHaveLength(1);
  });
});

describe('songs', () => {
  it('plays on the operating parent\'s profile; its end shows the resting card, never the song list', async () => {
    await kiosk();
    const id = await stage(SONG);
    expect(ackOf(id)).toEqual([expect.objectContaining({ ok: true })]);
    expect(h.song).toMatchObject({ lecture: { contentId: 'plex:11', title: 'A carol' }, startFresh: true });
    expect(localStorage.getItem('piano:user:default')).toBe('test-parent');
    act(() => h.song.onBack());
    expect(screen.queryByTestId('song')).toBeNull();
    expect(screen.getByTestId('stage-rest')).toBeTruthy();
    expect(where.pathname).toBe('/piano/stage');
  });

  it('the same song twice starts over; a failed one, and End the song, show the resting card', async () => {
    await kiosk();
    await stage(SONG); await stage(SONG);
    expect(h.songMounts).toBe(2);
    act(() => h.song.onFailed());
    expect(screen.getByTestId('stage-rest')).toBeTruthy();
    await stage(SONG);
    fireEvent.click(screen.getByRole('button', { name: 'End the song' }));
    expect(screen.getByTestId('stage-rest')).toBeTruthy();
  });

  it('speaker off: SPEAKER_OFF; lost during the song: the resting card', async () => {
    await kiosk();
    speaker(false);
    const id = await stage(SONG);
    expect(ackOf(id)[0]).toMatchObject({ ok: false, code: 'SPEAKER_OFF' });
    speaker(true);
    await stage(SONG);
    expect(screen.getByTestId('song')).toBeTruthy();
    speaker(false);
    expect(screen.queryByTestId('song')).toBeNull();
    expect(screen.getByTestId('stage-rest')).toBeTruthy();
    speaker(true);
    expect(screen.queryByTestId('song')).toBeNull();
  });

  it('closed: KARAOKE_CLOSED in the kiosk\'s own words, the resting card, and no phone asked', async () => {
    server.karaoke = 'denied';
    await kiosk();
    const id = await stage(SONG);
    expect(ackOf(id)).toEqual([expect.objectContaining({ ok: false, code: 'KARAOKE_CLOSED', error: KARAOKE_SCHOOL_MESSAGE })]);
    expect(screen.getByTestId('stage-rest')).toBeTruthy();
    expect(h.songMounts).toBe(0);
    expect(askedPhone()).toEqual([]);
  });

  it('closed with askParent: asks that same parent\'s phone for karaoke only; after a yes the next tap plays', async () => {
    server.karaoke = 'denied';
    await kiosk();
    const id = await stage({ ...SONG, askParent: true });
    expect(ackOf(id)[0].error).toBe(`${KARAOKE_SCHOOL_MESSAGE} Approve it on your phone, then tap the song again.`);
    expect(askedPhone().map((c) => c.body)).toEqual([{ subjectId: 'test-parent', approverId: 'test-parent', deviceId: DEVICE, areas: ['karaoke'] }]);
    expect(screen.queryByTestId('parent-code-pad')).toBeNull();
    server.answer = 'open';
    server.unlock = { subjectId: 'test-parent', areas: ['karaoke'], validForMs: 300_000, capForMs: 3_600_000 };
    await settle(3100);
    const again = await stage({ ...SONG, askParent: true });
    expect(ackOf(again)[0].ok).toBe(true);
    expect(screen.getByTestId('song')).toBeTruthy();
    expect(askedPhone()).toHaveLength(1);
  });

  it('a yes the page has not heard of yet is found by the tap itself', async () => {
    server.karaoke = 'denied';
    await kiosk();
    server.unlock = { subjectId: 'test-parent', areas: ['karaoke'], validForMs: 300_000, capForMs: 3_600_000 };
    const id = await stage({ ...SONG, askParent: true });
    expect(ackOf(id)[0].ok).toBe(true);
    expect(askedPhone()).toEqual([]);
  });

  it('a child\'s profile asks nobody, askParent or not', async () => {
    server.karaoke = 'denied';
    await kiosk();
    const id = await stage({ ...SONG, userId: 'test-learner', askParent: true });
    expect(ackOf(id)[0].error).toBe(KARAOKE_SCHOOL_MESSAGE);
    expect(askedPhone()).toEqual([]);
  });

  it('a phone that cannot be asked is said, with the way that still works', async () => {
    server.karaoke = 'denied'; server.phone = { ok: false, reason: 'no-phone' };
    await kiosk();
    const id = await stage({ ...SONG, askParent: true });
    expect(ackOf(id)[0].error).toContain('use the admin code');
  });

  it('access that closes during a song ends it on the resting card, and asks nobody', async () => {
    await kiosk();
    await stage({ ...SONG, askParent: true });
    server.karaoke = 'denied';
    await settle(15_100);
    expect(screen.queryByTestId('song')).toBeNull();
    expect(screen.getByTestId('stage-rest')).toBeTruthy();
    expect(askedPhone()).toEqual([]);
  });

  describe('a gate that is only being read again', () => {
    const gateEvent = () => act(() => { wsService._dispatch({ topic: 'state-gates', payload: { capabilityId: 'piano.karaoke' } }); });
    const singing = async () => { await kiosk(); await stage(SONG); expect(h.songMounts).toBe(1); };
    const playing = () => Boolean(screen.queryByTestId('song'));

    it('an event that leaves it open does not restart the song', async () => {
      await singing();
      gateEvent();
      expect(playing()).toBe(true);
      await settle(100);
      await settle(5000);
      expect(playing()).toBe(true);
      expect(h.songMounts).toBe(1);
    });
    it('an event that closes it ends the song at once', async () => {
      await singing();
      server.karaoke = 'denied';
      gateEvent();
      await settle(20);
      expect(playing()).toBe(false);
    });
    it('a read that does not answer ends the song after two seconds, for good', async () => {
      await singing();
      server.stall = true;
      gateEvent();
      await settle(1900);
      expect(playing()).toBe(true);
      await settle(200);
      expect(playing()).toBe(false);
      server.stall = false;
      await settle(20_000);
      expect(playing()).toBe(false);
    });
    it('one failed read is asked again: granted keeps the song, a second failure ends it', async () => {
      await singing();
      const api = h.api;
      let failures = 1;
      h.api = async (path, ...rest) => {
        if (path.includes('piano.karaoke') && failures > 0) { failures -= 1; throw new Error('offline'); }
        return api(path, ...rest);
      };
      gateEvent();
      for (let i = 0; i < 5; i += 1) await settle(20); // each answer has to reach the page before the next
      await settle(5000);
      expect(failures).toBe(0);
      expect(playing()).toBe(true);
      expect(h.songMounts).toBe(1);
      failures = Infinity;
      gateEvent();
      await settle(100);
      expect(playing()).toBe(false);
    });
  });

  it('a gate that never answers: STAGE_NOT_APPLIED, and the song does not start later', async () => {
    await kiosk();
    server.stall = true;
    const id = await stage(SONG, { settleMs: 3900 });
    expect(ackOf(id)[0]).toMatchObject({ ok: false, code: 'STAGE_NOT_APPLIED' });
    server.stall = false;
    await settle(20_000);
    expect(h.songMounts).toBe(0);
  });
});

describe('pictures of the show', () => {
  const picture = () => screen.getByTestId('stage-picture').querySelector('img');

  it('a background counts as shown once drawn, and is there again after another card', async () => {
    await kiosk();
    const id = await stage({ action: 'rest', title: 'Winter show', image: '/village.jpg' });
    expect(ackOf(id)).toHaveLength(0);
    act(() => { fireEvent.load(picture()); });
    await settle();
    expect(ackOf(id)[0]).toMatchObject({ ok: true });
    const titled = await stage({ action: 'picture', image: '/opener.jpg' });
    expect(picture().getAttribute('src')).toBe('/opener.jpg');
    act(() => { fireEvent.load(picture()); });
    await settle();
    expect(ackOf(titled)[0]).toMatchObject({ ok: true });
    await stage(SONG);
    act(() => h.song.onBack());
    expect(picture().getAttribute('src')).toBe('/village.jpg');
  });

  it('a picture that will not load leaves the village, and black shows nothing', async () => {
    await kiosk();
    const id = await stage({ action: 'rest', title: 'Winter show', image: '/gone.jpg' });
    act(() => { fireEvent.error(picture()); });
    await settle();
    expect(screen.getByTestId('stage-rest').textContent).toContain('Winter show');
    expect(ackOf(id)[0]).toMatchObject({ ok: true });
    const dark = await stage({ action: 'black' });
    expect(ackOf(dark)[0]).toMatchObject({ ok: true });
    expect(screen.queryByTestId('stage-rest')).toBeNull();
    expect(document.querySelector('.piano-stage').dataset.view).toBe('black');
  });
});

describe('the shell waits while the show has the screen', () => {
  const prompt = () => screen.queryByRole('dialog', { name: /who/i });
  const touch = () => act(() => { fireEvent.pointerDown(document.body); });

  it('an open who-is-playing prompt closes for a command, and does not come back on the stage or its score', async () => {
    await kiosk();
    await settle(3 * 60_000); touch();
    expect(prompt()).toBeTruthy();
    await stage({ action: 'rest' });
    expect(prompt()).toBeNull();
    await settle(3 * 60_000); touch();
    expect(prompt()).toBeNull();
    await stage(SCORE);
    await settle(3 * 60_000); touch();
    expect(prompt()).toBeNull();
  });

  it('idle and key mashing do not send the stage home, and the screen is held, until some hours after the last command', async () => {
    expect((await vi.importActual('./PianoKiosk/stage/stageState.js')).STAGE_HOLD_MS).toBe(3 * 3600_000);
    await kiosk();
    await stage({ action: 'rest' });
    expect(h.awake.get('stage')).toBe(true);
    act(() => h.goHome());
    await settle(15 * 60_000);
    expect(where.pathname).toBe('/piano/stage');
    await settle(6 * 60_000);
    expect(h.awake.get('stage')).toBe(false);
    await settle(10 * 60_000);
    expect(where.pathname).toBe('/piano');
  }, 120_000);

  it.each(['stage', 'score'])('a reload on the %s does not hold the screen for longer', async (page) => {
    await kiosk();
    await stage(page === 'stage' ? { action: 'rest' } : SCORE);
    await settle(15 * 60_000);
    await reload(where.pathname + where.search);
    expect(h.awake.get('stage')).toBe(true);
    await settle(6 * 60_000);
    expect(h.awake.get('stage')).toBe(false);
    await reload(where.pathname + where.search);
    expect(h.awake.get('stage')).toBe(false);
  }, 120_000);

  it('playing the keys opens Studio from the menu, and never from the stage', async () => {
    h.notes = { activeNotes: new Map(), noteHistory: Array.from({ length: 10 }, (_, i) => ({ note: 60 + i, startTime: i * 500 })) };
    await kiosk('/piano/stage');
    expect(where.pathname).toBe('/piano/stage');
    view.unmount();
    await kiosk('/piano');
    expect(where.pathname).toBe('/piano/studio');
  });
});

describe('music and the end of a show', () => {
  let playing;
  beforeEach(() => {
    playing = false;
    vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(() => !playing);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => { playing = true; });
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => { playing = false; });
    const api = h.api;
    h.api = (path, ...rest) => (String(path).includes('/queue/') ? Promise.resolve({ items: [{ contentId: 'plex:1', title: 'Carol', mediaUrl: 'a.mp3' }] }) : api(path, ...rest));
  });
  afterEach(() => { vi.restoreAllMocks(); });
  const music = { queue: 'plex:5' };
  const transport = async (action) => {
    act(() => { wsService._dispatch({ timestamp: Date.now(), ...buildCommandEnvelope({ targetDevice: DEVICE, command: 'transport', commandId: `t-${action}`, params: { action } }), topic: SCREEN_COMMAND_TOPIC(DEVICE) }); });
    await settle(50);
    return ackOf(`t-${action}`)[0];
  };

  it('plays a picture’s music here, takes Pause and Play, and stops with the next card that has none', async () => {
    await kiosk();
    const id = await stage({ action: 'picture', image: '/a.jpg', music });
    await act(async () => { fireEvent.load(screen.getByTestId('stage-picture').querySelector('img')); });
    expect(ackOf(id)[0]).toMatchObject({ ok: true });
    expect(playing).toBe(true);
    expect(await transport('pause')).toMatchObject({ ok: true });
    expect(playing).toBe(false);
    expect(await transport('play')).toMatchObject({ ok: true });
    expect(playing).toBe(true);
    await stage({ action: 'black' });
    expect(playing).toBe(false);
    expect(screen.queryByTestId('stage-music')).toBeNull();
  });

  it('goes back to its own menu when the show ends, and no longer holds the screen', async () => {
    await kiosk();
    await stage({ action: 'rest', title: 'Winter show', music });
    expect(h.awake.get('stage')).toBe(true);
    const id = await stage({ action: 'end' });
    expect(ackOf(id)[0]).toMatchObject({ ok: true });
    expect(where.pathname).not.toMatch('/stage');
    expect(h.awake.get('stage')).toBe(false);
    expect(playing).toBe(false);
  });
});
