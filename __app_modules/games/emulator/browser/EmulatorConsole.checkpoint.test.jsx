import React from 'react';
import { webcrypto, randomUUID } from 'node:crypto';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { render, fireEvent, waitFor, act, cleanup } from '@testing-library/react';
import { EmulatorConsole } from './EmulatorConsole.jsx';
import { createEmulatorCheckpointHarness, createMemoryCheckpointJournal } from '../../../../tests/_lib/emulatorCheckpointHarness.mjs';
import { createCheckpointClient, checkpointDigest } from './core/checkpointClient.js';
import { recoveryChoices } from './core/recoveryChoices.js';
let env, client, journal, originalCrypto;
const captured = label => ({ state: new Uint8Array(Buffer.from(`state-${label}`)), battery: new Uint8Array(Buffer.from(`battery-${label}`)) });
beforeEach(() => {
  originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
  env = createEmulatorCheckpointHarness(); client = createCheckpointClient({ fetchImpl: env.fetchImpl }); journal = createMemoryCheckpointJournal();
});
afterEach(async () => { cleanup(); await new Promise(done => setTimeout(done, 20)); env.cleanup(); if (originalCrypto) Object.defineProperty(globalThis, 'crypto', originalCrypto); });
const CONTINUE = /^Continue the saved game/, MOMENT = /^Back to the exact moment/;
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
async function seed(label) {
  const description = (await client.getCheckpoint(env.key)).data;
  const data = captured(label);
  const result = await client.putCheckpoint(env.key, { expectedRevision: description.head?.revision ?? null,
    provenance: description.provenance, captureId: randomUUID(), sessionId: randomUUID(), sequence: 1,
    snapshot: data.state, battery: data.battery });
  expect(result.status).toBe('ok'); return result.data.head;
}
async function playable(view) {
  await waitFor(() => expect(view.engines.at(-1).setProgressPlayable).toHaveBeenLastCalledWith(true));
  await act(async () => {});
}
async function continueSave(view) {
  fireEvent.click(await view.findByRole('button', { name: CONTINUE }));
}
// The erase confirm ignores input for 500ms after it appears (double-tap guard).
const waitForEraseArm = () => act(async () => { await new Promise(done => setTimeout(done, 550)); });
async function openErase(view) {
  fireEvent.click(view.container.querySelector('[data-hotspot-id="power"]'));
  fireEvent.click(view.getByRole('button', { name: 'Erase saved game' }));
  await waitForEraseArm();
  return view.getByRole('button', { name: 'Erase and start new' });
}
function setup({ protectedClient = client, props = {}, rejectRestore = false, firstFrame = async () => true, files = async () => {} } = {}) {
  let data = captured('startup'), volume = 0;
  const engines = [];
  const factories = {
    checkGameFile: files,
    createEngine: () => {
      const engine = { boot: vi.fn(async () => { data = captured('startup'); }), pause: vi.fn(), resume: vi.fn(), destroy: vi.fn(),
        setProgressPlayable: vi.fn(), captureState: vi.fn(() => data.state), captureSave: vi.fn(() => data.battery),
        setVolume: value => { volume = value; }, getEjsVolume: () => volume,
        confirmFirstFrame: vi.fn(firstFrame),
        restoreCheckpoint: vi.fn(async resume => {
          if (rejectRestore) return { status: 'error', error: 'Could not restore saved progress.' };
          if (resume.kind === 'state') data = { state: resume.data, battery: resume.battery ?? data.battery };
          return { status: 'ok', verified: true, provenance: engine.provenance, artifactHash: resume.data ? await checkpointDigest(resume.data) : null };
        }),
      };
      engines.push(engine); return engine;
    },
    createMixer: ({ setGameVolume }) => ({ stopMusic() {}, playMusic() {}, playCue() {}, muteBus() {}, setBusVolume: (bus, value) => { if (bus === 'game') setGameVolume(value); } }),
    createSession: ({ engine, engineConfig }) => ({
      start: async () => { engine.provenance = engineConfig.checkpointProvenance; await engine.boot(); await engineConfig.afterBoot?.(engine); return {}; },
      destroy: () => engine.destroy(), getGameState: () => ({}), runActions() {},
    }),
    createClip: () => ({}),
  };
  const onExit = vi.fn(); let guard;
  const element = (overrides = {}) => (<EmulatorConsole
    game={{ id: env.key.gameId, system: env.key.system, title: 'Example Quest', romUrl: '/rom', presentation: { hotspots: [{ id: 'logo', action: 'exit', region: { x: 0, y: 0, width: 10, height: 10 } }, { id: 'power', action: 'reset', region: { x: 20, y: 0, width: 10, height: 10 } }] } }}
    engineConfig={{ core: 'gb', pathtodata: '/engine/' }}
    governanceGate={{ mode: 'open', isPlayable: () => true, getStatus: () => ({ state: 'playing' }), onChange: () => () => {} }}
    persistence={{ userId: env.key.user, persist: true, saveMode: 'battery', checkpoint: { key: env.key, client: protectedClient, journal, variant: 'wasm' } }}
    factories={factories} autosaveSeconds={0} showInputActivity={false} onExit={onExit}
    onExitGuardReady={next => { guard = next; }} {...props} {...overrides} />);
  const view = render(element());
  return { ...view, engines, onExit, rerenderProps: overrides => view.rerender(element(overrides)), getGuard: () => guard, advance: label => { data = captured(label); } };
}
describe('console protected checkpoint wiring', () => {
  it('keeps native boot and autosave behind a slow checkpoint read, including after unmount', async () => {
    const held = deferred();
    const view = setup({ protectedClient: { ...client, getCheckpoint: async (...args) => { await held.promise; return client.getCheckpoint(...args); } }, props: { autosaveSeconds: 0.01 } });
    await act(async () => { await new Promise(done => setTimeout(done, 35)); });
    expect(view.engines[0].boot).not.toHaveBeenCalled(); expect(view.engines[0].captureState).not.toHaveBeenCalled();
    expect(view.container.querySelector('.emulator-progress-card .ds-slot--loading .ds-skeleton')).toBeTruthy();
    view.unmount(); held.resolve(); await new Promise(done => setTimeout(done, 20));
    expect(view.engines[0].boot).not.toHaveBeenCalled(); expect(await env.repository.read(env.key)).toBeNull();
  });
  it('shows failed restoration and cannot persist fresh startup bytes on teardown', async () => {
    const previous = await seed('previous');
    const view = setup({ rejectRestore: true }); await continueSave(view);
    await waitFor(() => expect(view.getByText(/Could not restore saved progress/)).toBeTruthy());
    view.unmount(); expect((await env.repository.read(env.key)).revision).toBe(previous.revision);
    expect(view.engines[0].captureState).not.toHaveBeenCalled();
  });
  for (const exit of ['bezel', 'menu', 'hotspot', 'host']) it(`awaits the final acknowledged bytes through the ${exit} exit`, async () => {
    const held = deferred();
    const view = setup({ protectedClient: { ...client, putCheckpoint: async (...args) => { await held.promise; return client.putCheckpoint(...args); } } });
    await waitFor(() => expect(view.engines[0].restoreCheckpoint).toHaveBeenCalled());
    await act(async () => {}); view.advance('final');
    let hostExit;
    if (exit === 'bezel') fireEvent.click(view.getByRole('button', { name: 'Exit emulator' }));
    if (exit === 'menu') { fireEvent.click(view.getByRole('button', { name: 'Game menu' })); fireEvent.click(view.getByRole('button', { name: 'Exit game' })); }
    if (exit === 'hotspot') fireEvent.click(view.container.querySelector('[data-hotspot-id="logo"]'));
    if (exit === 'host') hostExit = view.getGuard()();
    expect(view.onExit).not.toHaveBeenCalled(); expect(await env.repository.read(env.key)).toBeNull();
    held.resolve();
    if (exit === 'host') expect((await hostExit).status).toBe('ok');
    else await waitFor(() => expect(view.onExit).toHaveBeenCalledTimes(1));
    expect((await env.repository.read(env.key)).snapshot.toString()).toBe('state-final');
    expect((await env.repository.read(env.key)).battery.toString()).toBe('battery-final');
  });
});


describe('console recovery, claims and failed exits', () => {
  it('keeps the native game available after a failed exit, then retries the latest paused bytes', async () => {
    let fail = true;
    const view = setup({ protectedClient: { ...client, putCheckpoint: (...args) => fail ? Promise.resolve({ status: 'error', code: 'ECHECKPOINTUNAVAILABLE', error: 'Saving is unavailable' }) : client.putCheckpoint(...args) } });
    await playable(view); view.advance('final'); fireEvent.click(view.getByRole('button', { name: 'Exit emulator' }));
    await waitFor(() => expect(view.getByText('Saving is unavailable')).toBeTruthy());
    expect(view.onExit).not.toHaveBeenCalled(); expect(view.engines[0].destroy).not.toHaveBeenCalled();
    view.advance('latest-paused'); fail = false; fireEvent.click(view.getByRole('button', { name: 'Retry saving' }));
    await playable(view); expect((await env.repository.read(env.key)).snapshot.toString()).toBe('state-latest-paused');
  });
  it('leaves the running native game in place when reset fails', async () => {
    const view = setup({ protectedClient: { ...client, resetCheckpoint: async () => ({ status: 'error', code: 'ECHECKPOINTUNAVAILABLE', error: 'Reset is unavailable' }) } });
    await playable(view); view.advance('latest');
    fireEvent.pointerDown(await openErase(view));
    await waitFor(() => expect(view.getByText('Reset is unavailable')).toBeTruthy());
    expect(view.engines).toHaveLength(1); expect(view.engines[0].destroy).not.toHaveBeenCalled();
    expect((await env.repository.read(env.key)).snapshot.toString()).toBe('state-latest');
    fireEvent.click(view.getByRole('button', { name: 'Retry saving' })); await playable(view);
    expect(view.engines).toHaveLength(1);
  });
  it('retains the current paused branch when explicitly restoring an earlier saved copy through a native reboot', async () => {
    const first = await seed('first'); const second = await seed('second');
    const view = setup(); await continueSave(view); await playable(view); view.advance('current-paused');
    fireEvent.click(view.getByRole('button', { name: 'Game menu' })); fireEvent.click(view.getByRole('button', { name: 'Recover progress' }));
    await waitFor(() => expect(view.getByRole('dialog', { name: 'Recover progress' })).toBeTruthy());
    const choices = recoveryChoices('battery', (await env.repository.inspectRecovery(env.key)).checkpoints);
    const index = choices.findIndex(choice => choice.at === first.createdAt) + 1;
    fireEvent.click(await view.findByRole('button', { name: new RegExp(`^In-game save ${index} `) }));
    await waitFor(() => expect(view.engines).toHaveLength(2)); await playable(view);
    expect((await env.repository.read(env.key)).snapshot.toString()).toBe('state-first');
    expect((await env.repository.readRecoveryRevision(env.key, second.revision)).snapshot.toString()).toBe('state-second');
    expect(Buffer.from((await journal.listArchived(env.key))[0].snapshot).toString()).toBe('state-current-paused');
  });
  it('transfers an owned guest capture into the claimed identity without reverting to startup or reclaiming it after reset', async () => {
    const view = setup({ props: { persistence: { saveMode: 'battery', persist: false, userId: null } } });
    await waitFor(() => expect(view.engines[0].boot).toHaveBeenCalled()); await act(async () => {}); view.advance('guest');
    const persistence = { userId: env.key.user, persist: true, saveMode: 'battery', intent: 'claim', claimId: randomUUID(), checkpoint: { key: env.key, client, journal, variant: 'wasm' } };
    view.rerenderProps({ persistence }); await waitFor(() => expect(view.engines).toHaveLength(2)); await playable(view);
    expect((await env.repository.read(env.key)).snapshot.toString()).toBe('state-guest');
    fireEvent.pointerDown(await openErase(view));
    await waitFor(() => expect(view.engines).toHaveLength(3)); await playable(view);
    expect((await env.repository.read(env.key)).kind).toBe('reset');
    expect(view.engines.at(-1).restoreCheckpoint.mock.calls[0][0].kind).toBe('fresh');
  });
  it('starts fresh only after an explicit recovery reset is acknowledged and preserves the previous record', async () => {
    const previous = await seed('previous'); const view = setup({ rejectRestore: true }); await continueSave(view);
    await view.findByText(/Could not restore saved progress/);
    fireEvent.click(view.getByRole('button', { name: 'Review recovery copies' }));
    fireEvent.click(await view.findByRole('button', { name: 'Start a fresh game' })); await waitForEraseArm();
    fireEvent.pointerDown(view.getByRole('button', { name: 'Erase and start new' }));
    await waitFor(async () => expect((await env.repository.read(env.key)).kind).toBe('reset'));
    expect((await env.repository.readRecoveryRevision(env.key, previous.revision)).snapshot.toString()).toBe('state-previous');
  });
});

it('lets keyboard/controller intent select a recovery copy after the game menu closes', async () => {
  const first = await seed('first'); const view = setup(); await continueSave(view); await playable(view);
  fireEvent.click(view.getByRole('button', { name: 'Game menu' })); fireEvent.click(view.getByRole('button', { name: 'Recover progress' }));
  const restore = await view.findByRole('button', { name: /^In-game save/ }); restore.focus();
  fireEvent.keyDown(window, { key: 'Enter' });
  await waitFor(() => expect(view.engines).toHaveLength(2)); await playable(view);
  expect((await env.repository.read(env.key)).restoredFrom).toBe(first.revision);
});
it('supports keyboard reset confirmation and submits only one reset for pointer-down plus click', async () => {
  const resetCheckpoint = vi.fn((...args) => client.resetCheckpoint(...args));
  const view = setup({ protectedClient: { ...client, resetCheckpoint } }); await playable(view);
  const start = await openErase(view); start.focus(); fireEvent.keyDown(window, { key: 'Enter' });
  await waitFor(() => expect(view.engines).toHaveLength(2)); await playable(view); expect(resetCheckpoint).toHaveBeenCalledTimes(1);
  const next = await openErase(view);
  fireEvent.pointerDown(next); fireEvent.click(next); await waitFor(() => expect(view.engines).toHaveLength(3));
  expect(resetCheckpoint).toHaveBeenCalledTimes(2);
});

for (const exit of ['back', 'cancel', 'bezel', 'menu', 'host']) it(`can leave recovery inspection with ${exit} and preserve the running game`, async () => {
  const view = setup(); await playable(view); view.advance('inspected');
  fireEvent.click(view.getByRole('button', { name: 'Game menu' })); fireEvent.click(view.getByRole('button', { name: 'Recover progress' }));
  await waitFor(() => expect(view.getByRole('button', { name: 'Refresh copies' })).toBeTruthy());
  if (exit === 'host') expect((await view.getGuard()()).status).toBe('ok');
  else if (exit === 'bezel') fireEvent.click(view.getByRole('button', { name: 'Exit emulator' }));
  else {
    if (exit === 'cancel') fireEvent.click(view.getByRole('button', { name: 'Cancel', exact: true }));
    else fireEvent.keyDown(window, { key: 'Escape' });
    await playable(view);
    expect(view.engines).toHaveLength(1);
    if (['back', 'cancel'].includes(exit)) expect(view.onExit).not.toHaveBeenCalled();
    else { fireEvent.click(view.getByRole('button', { name: 'Game menu' })); fireEvent.click(view.getByRole('button', { name: 'Exit game' })); }
  }
  if (['bezel', 'menu'].includes(exit)) await waitFor(() => expect(view.onExit).toHaveBeenCalledTimes(1));
  await waitFor(async () => expect((await env.repository.read(env.key)).snapshot.toString()).toBe('state-inspected'));
});

describe('restart keeps the in-game save; erasing takes a second confirmation', () => {
  const power = view => fireEvent.click(view.container.querySelector('[data-hotspot-id="power"]'));
  it('offers Keep playing (focused), Restart game and Erase saved game for a battery game with a player', async () => {
    const view = setup({ props: { nowPlaying: { name: 'Test Learner' } } }); await playable(view); power(view);
    await waitFor(() => expect(document.activeElement).toBe(view.getByRole('button', { name: 'Keep playing' })));
    expect(view.getByRole('button', { name: 'Restart game' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Erase saved game' })).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Start over' })).toBeNull();
  });
  it('exit right after an in-game save resumes from that save: Restart reboots from the latest in-game save without a reset', async () => {
    const resetCheckpoint = vi.fn((...args) => client.resetCheckpoint(...args));
    const view = setup({ protectedClient: { ...client, resetCheckpoint } }); await playable(view);
    view.advance('two'); power(view); fireEvent.click(view.getByRole('button', { name: 'Restart game' }));
    await waitFor(() => expect(view.engines).toHaveLength(2)); await playable(view);
    const resume = view.engines[1].restoreCheckpoint.mock.calls[0][0];
    expect(resume.kind).toBe('battery'); expect(Buffer.from(resume.data).toString()).toBe('battery-two');
    expect(resetCheckpoint).not.toHaveBeenCalled();
    expect((await env.repository.read(env.key)).battery.toString()).toBe('battery-two');
  });
  it('Erase saved game asks again, names the player, and writes nothing until confirmed', async () => {
    const resetCheckpoint = vi.fn((...args) => client.resetCheckpoint(...args));
    const view = setup({ protectedClient: { ...client, resetCheckpoint }, props: { nowPlaying: { name: 'Test Learner' } } }); await playable(view);
    power(view); fireEvent.click(view.getByRole('button', { name: 'Erase saved game' }));
    expect(view.getByText("Erase Test Learner's saved game?")).toBeTruthy();
    expect(view.getByText("This can't be undone from the game. The old save stays in recovery.")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(view.getByRole('button', { name: 'Keep playing' })));
    expect(resetCheckpoint).not.toHaveBeenCalled(); await waitForEraseArm();
    fireEvent.click(view.getByRole('button', { name: 'Erase and start new' }));
    await waitFor(() => expect(view.engines).toHaveLength(2)); expect(resetCheckpoint).toHaveBeenCalledTimes(1);
  });
  it('the erased save stays restorable from recovery', async () => {
    const view = setup(); await playable(view); view.advance('kept');
    fireEvent.click(await openErase(view)); await waitFor(() => expect(view.engines).toHaveLength(2)); await playable(view);
    const copies = await env.repository.inspectRecovery(env.key);
    const erased = copies.checkpoints.find(point => point.usable && point.kind !== 'reset' && point.artifacts?.battery);
    expect((await env.repository.readRecoveryRevision(env.key, erased.revision)).battery.toString()).toBe('battery-kept');
  });
  it('Restart after an erase keeps the new game, with no error and no second reset', async () => {
    const resetCheckpoint = vi.fn((...args) => client.resetCheckpoint(...args));
    const view = setup({ protectedClient: { ...client, resetCheckpoint } }); await playable(view); fireEvent.click(await openErase(view));
    await waitFor(() => expect(view.engines).toHaveLength(2)); await playable(view);
    expect(view.engines[1].restoreCheckpoint.mock.calls[0][0].kind).toBe('fresh');
    view.advance('new-game'); power(view); fireEvent.click(view.getByRole('button', { name: 'Restart game' }));
    await waitFor(() => expect(view.engines).toHaveLength(3)); await playable(view);
    const resume = view.engines[2].restoreCheckpoint.mock.calls[0][0];
    expect(resume.kind).toBe('battery'); expect(Buffer.from(resume.data).toString()).toBe('battery-new-game');
    expect(view.queryByRole('alertdialog')).toBeNull();
    expect(resetCheckpoint).toHaveBeenCalledTimes(1);
  });
  it('an anonymous game keeps the single Start over button', async () => {
    const view = setup({ props: { persistence: { saveMode: 'battery', persist: false, userId: null } } });
    await waitFor(() => expect(view.engines[0].boot).toHaveBeenCalled()); await act(async () => {});
    power(view);
    expect(view.getByRole('button', { name: 'Start over' })).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Restart game' })).toBeNull();
  });
});

describe('launch card: the player chooses their save or where they stopped', () => {
  it('holds the boot on a card with the newest progress focused when both exist, and takes the in-game save when picked', async () => {
    await seed('both'); const view = setup();
    const keep = await view.findByRole('button', { name: CONTINUE });
    await waitFor(() => expect(document.activeElement).toBe(view.getByRole('button', { name: MOMENT })));
    expect(view.engines[0].boot).not.toHaveBeenCalled();
    fireEvent.click(keep); await playable(view);
    const resume = view.engines[0].restoreCheckpoint.mock.calls[0][0];
    expect(resume.kind).toBe('battery'); expect(Buffer.from(resume.data).toString()).toBe('battery-both');
  });
  it('says the game is open when the card is up, and not while the save is still being read', async () => {
    await seed('both'); const held = deferred(); const onArcadeGameOpened = vi.fn(); const onArcadeGameSessionStateChange = vi.fn();
    const view = setup({ props: { onArcadeGameOpened, onArcadeGameSessionStateChange },
      protectedClient: { ...client, getCheckpoint: async (...args) => { await held.promise; return client.getCheckpoint(...args); } } });
    await act(async () => { await new Promise(done => setTimeout(done, 20)); });
    expect(onArcadeGameOpened).not.toHaveBeenCalled();
    held.resolve(); await view.findByRole('button', { name: CONTINUE });
    await waitFor(() => expect(onArcadeGameOpened).toHaveBeenCalled()); expect(view.engines[0].boot).not.toHaveBeenCalled();
    expect(onArcadeGameSessionStateChange).not.toHaveBeenCalledWith('playing');
  });
  it('says a game with no card is open at its first frame, before it says it plays', async () => {
    const frame = deferred(); const calls = [];
    const view = setup({ firstFrame: () => frame.promise,
      props: { onArcadeGameOpened: () => calls.push('opened'), onArcadeGameSessionStateChange: state => calls.push(state) } });
    await waitFor(() => expect(view.engines[0].confirmFirstFrame).toHaveBeenCalled());
    expect(calls).toEqual(['paused']);
    await act(async () => { frame.resolve(true); });
    await waitFor(() => expect(calls).toEqual(['paused', 'opened', 'playing']));
  });
  it('says the game is open when it asks which recovery copy to use, before any card or picture', async () => {
    const onArcadeGameOpened = vi.fn();
    const view = setup({ props: { onArcadeGameOpened },
      protectedClient: { ...client, getCheckpoint: async () => ({ status: 'error', code: 'ECHECKPOINTUNAVAILABLE', error: 'Offline' }) } });
    const review = await view.findByRole('button', { name: 'Review recovery copies' });
    expect(onArcadeGameOpened).not.toHaveBeenCalled();
    fireEvent.click(review); await view.findByRole('dialog', { name: 'Recover progress' });
    await waitFor(() => expect(onArcadeGameOpened).toHaveBeenCalled());
    expect(view.engines[0].boot).not.toHaveBeenCalled();
  });
  it('never says a game that drew nothing is open', async () => {
    const onArcadeGameOpened = vi.fn();
    const view = setup({ firstFrame: async () => false, props: { onArcadeGameOpened } });
    await waitFor(() => expect(view.engines[0].confirmFirstFrame).toHaveBeenCalled()); await act(async () => {});
    expect(onArcadeGameOpened).not.toHaveBeenCalled();
  });
  it('loads the snapshot only when the player picks where they stopped', async () => {
    await seed('both'); const view = setup();
    fireEvent.click(await view.findByRole('button', { name: MOMENT })); await playable(view);
    const resume = view.engines[0].restoreCheckpoint.mock.calls[0][0];
    expect(resume.kind).toBe('state'); expect(Buffer.from(resume.data).toString()).toBe('state-both');
  });
  it('boots straight to the in-game save with no card when there is no snapshot', async () => {
    const description = (await client.getCheckpoint(env.key)).data;
    const imported = await client.importCheckpoint(env.key, { expectedRevision: null, provenance: description.provenance, captureId: randomUUID(),
      sessionId: randomUUID(), sequence: 1, snapshot: null, battery: captured('only').battery });
    expect(imported.status).toBe('ok');
    const view = setup(); await playable(view);
    expect(view.queryByRole('button', { name: CONTINUE })).toBeNull();
    const resume = view.engines[0].restoreCheckpoint.mock.calls[0][0];
    expect(resume.kind).toBe('battery'); expect(Buffer.from(resume.data).toString()).toBe('battery-only');
  });
});

describe('the start card on a screen a game was sent to', () => {
  const nowPlaying = { userId: 'user_5', name: 'Child A', avatarSrc: '/child-a.jpg' };
  const startedBy = { userId: 'adult-a', name: 'Adult A' };
  /** A save somebody else made on top of the player's own. */
  async function visit(label) {
    const { head, provenance } = await env.service.read(env.key);
    const data = captured(label);
    return env.service.commit(env.key, { expectedRevision: head.revision, provenance, captureId: randomUUID(), sessionId: randomUUID(), sequence: 1,
      snapshot: Buffer.from(data.state), battery: Buffer.from(data.battery), playedBy: { actor: 'adult-a', deviceId: 'office-tv' } });
  }
  it('says whose game it is, which game, and who started it', async () => {
    await seed('both'); const view = setup({ props: { nowPlaying, startedBy } });
    const card = await view.findByRole('dialog', { name: "Child A's game" });
    expect(card.textContent).toContain('Example Quest');
    expect(card.textContent).toContain("Started by Adult A. What you play is saved in Child A's game.");
    const picture = card.querySelector('img'); expect(picture.getAttribute('src')).toBe('/child-a.jpg');
    fireEvent.error(picture); expect(card.querySelector('img')).toBeNull();
  });
  it('goes back to the save from before somebody else played, through recovery, and keeps theirs', async () => {
    const own = await seed('own'); const theirs = await visit('visit');
    const view = setup({ props: { nowPlaying } });
    fireEvent.click(await view.findByRole('button', { name: /^Back to the save from today, .* before adult-a started this game/ })); await playable(view);
    const [resume] = view.engines[0].restoreCheckpoint.mock.calls[0];
    expect(resume.kind).toBe('state');
    expect(Buffer.from(resume.data).toString()).toBe('state-own'); expect(Buffer.from(resume.battery).toString()).toBe('battery-own');
    const history = await env.repository.history(env.key);
    expect(history[0]).toMatchObject({ kind: 'recover', restoredFrom: own.revision });
    expect(history.map(({ revision }) => revision)).toContain(theirs.revision);
  });
  it('looks for the game file before the saved game, and says when it is missing', async () => {
    await seed('own'); const getCheckpoint = vi.fn((...args) => client.getCheckpoint(...args));
    let missing = true; const onStartFailed = vi.fn();
    const checkGameFile = vi.fn(async () => { if (missing) throw Object.assign(new Error('raw words'), { startFailure: 'NO_COPY' }); });
    const view = setup({ protectedClient: { ...client, getCheckpoint }, files: checkGameFile, props: { nowPlaying, onStartFailed } });
    expect(await view.findByText('This game is not on this server')).toBeTruthy();
    expect(onStartFailed).toHaveBeenCalledWith('NO_COPY'); expect(checkGameFile).toHaveBeenCalledWith('/rom');
    expect(getCheckpoint).not.toHaveBeenCalled(); expect(view.container.ownerDocument.body.textContent).not.toContain('raw words');
    missing = false; fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    expect(await view.findByRole('button', { name: CONTINUE })).toBeTruthy();
  });
  describe('a save that cannot be opened is reported at once', () => {
    const unread = (code) => ({ ...client, getCheckpoint: vi.fn(async () => ({ status: 'error', code, error: 'raw words' })), putCheckpoint: vi.fn(), resetCheckpoint: vi.fn() });
    const sentHere = (protectedClient) => ({ userId: env.key.user, persist: true, saveMode: 'battery', checkpoint: { key: env.key, client: protectedClient, journal, variant: 'wasm', sendId: 'send-1' } });
    it('on a screen it was sent to: the player reads why, with nothing left to do there, and the save is not touched', async () => {
      const onStartFailed = vi.fn(); const damaged = unread('ECHECKPOINTCORRUPT');
      const view = setup({ props: { onStartFailed, persistence: sentHere(damaged) } });
      expect(await view.findByText('The saved game could not be read')).toBeTruthy();
      expect(onStartFailed.mock.calls).toEqual([['SAVE_UNREADABLE']]);
      expect(view.queryByRole('button', { name: /Try again|Retry|recovery/ })).toBeNull();
      expect(view.container.textContent).not.toContain('raw words');
      fireEvent.click(view.getAllByRole('button', { name: 'Exit game' }).at(-1));
      await waitFor(() => expect(view.onExit).toHaveBeenCalled());
      expect(damaged.putCheckpoint).not.toHaveBeenCalled(); expect(damaged.resetCheckpoint).not.toHaveBeenCalled();
      expect(view.engines[0].boot).not.toHaveBeenCalled();
    });
    it('in the arcade the recovery copies stay on offer', async () => {
      const onStartFailed = vi.fn();
      const view = setup({ protectedClient: unread('ECHECKPOINTCORRUPT'), props: { onStartFailed } });
      expect(await view.findByRole('button', { name: 'Review recovery copies' })).toBeTruthy();
      expect(onStartFailed.mock.calls).toEqual([['SAVE_UNREADABLE']]);
    });
    it('a server that did not answer can be tried again', async () => {
      const onStartFailed = vi.fn(); const away = unread('ECHECKPOINTUNAVAILABLE');
      const view = setup({ props: { onStartFailed, persistence: sentHere(away) } });
      expect(await view.findByRole('button', { name: 'Retry' })).toBeTruthy();
      expect(onStartFailed.mock.calls).toEqual([['CORE_FAILED']]);
    });
    it('so is one the emulator does not take', async () => {
      await seed('own'); const onStartFailed = vi.fn();
      const view = setup({ rejectRestore: true, props: { onStartFailed } });
      await continueSave(view);
      expect(await view.findByText('Could not restore saved progress.')).toBeTruthy();
      expect(onStartFailed.mock.calls).toEqual([['CORE_FAILED']]);
    });
  });
  it('says so when that save cannot be read, and asks again on Retry', async () => {
    await seed('own'); await visit('visit');
    const view = setup({ props: { nowPlaying }, protectedClient: { ...client, getRecoveryRevision: async () => ({ status: 'error', code: 'ECHECKPOINTUNAVAILABLE', error: 'Offline' }) } });
    fireEvent.click(await view.findByRole('button', { name: /^Back to the save from/ }));
    fireEvent.click(await view.findByRole('button', { name: 'Retry' }));
    expect(await view.findByRole('button', { name: CONTINUE })).toBeTruthy();
    expect(view.engines[0].boot).not.toHaveBeenCalled();
  });
  it('boots without a Play dialog when the host warns about unsaved progress', async () => {
    const view = setup({ props: { cannotSaveHere: true, confirmUnsaved: false, persistence: { saveMode: 'none', persist: false, userId: null } } });
    await waitFor(() => expect(view.engines[0].boot).toHaveBeenCalled());
    expect(view.queryByRole('button', { name: 'Play' })).toBeNull();
  });
  it('says before a game that cannot save starts, once', async () => {
    const view = setup({ firstFrame: async () => false, props: { cannotSaveHere: true, persistence: { saveMode: 'none', persist: false, userId: null } } });
    const card = await view.findByRole('dialog', { name: 'Example Quest' });
    expect(card.textContent).toContain('This game cannot save here');
    expect(view.engines[0].boot).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(view.engines[0].boot).toHaveBeenCalled());
    fireEvent.click(await view.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(view.engines.at(-1).boot).toHaveBeenCalled()); expect(view.engines).toHaveLength(2);
    expect(view.queryByRole('button', { name: 'Play' })).toBeNull();
  });
});

describe('final review fixes', () => {
  const power = view => fireEvent.click(view.container.querySelector('[data-hotspot-id="power"]'));
  it('a double tap on Erase saved game does not erase: the confirm ignores input for a moment after it appears', async () => {
    const resetCheckpoint = vi.fn((...args) => client.resetCheckpoint(...args));
    const view = setup({ protectedClient: { ...client, resetCheckpoint } }); await playable(view);
    power(view); fireEvent.click(view.getByRole('button', { name: 'Erase saved game' }));
    const confirm = view.getByRole('button', { name: 'Erase and start new' });
    fireEvent.pointerDown(confirm); fireEvent.click(confirm);
    await act(async () => { await new Promise(done => setTimeout(done, 20)); });
    expect(resetCheckpoint).not.toHaveBeenCalled();
    expect(view.getByRole('button', { name: 'Erase and start new' })).toBeTruthy();
  });
  it('Back on the launch card does not exit the game', async () => {
    await seed('both'); const view = setup();
    await view.findByRole('button', { name: CONTINUE });
    fireEvent.keyDown(window, { key: 'Escape' });
    await act(async () => {});
    expect(view.onExit).not.toHaveBeenCalled();
    expect(view.getByRole('button', { name: CONTINUE })).toBeTruthy();
  });
  it('the power switch and game menu stay closed while the launch card waits', async () => {
    await seed('both'); const view = setup();
    await view.findByRole('button', { name: CONTINUE });
    power(view); fireEvent.click(view.getByRole('button', { name: 'Game menu' }));
    expect(view.queryByRole('button', { name: 'Restart game' })).toBeNull();
    expect(view.queryByRole('dialog', { name: 'Game menu' })).toBeNull();
  });
  it('a Restart whose reboot lands in recovery does not swallow the next launch card', async () => {
    await seed('both');
    let failNext = false;
    const view = setup({ protectedClient: { ...client, getCheckpoint: async (...args) => failNext ? (failNext = false, { status: 'error', code: 'ECHECKPOINTUNAVAILABLE', error: 'Offline' }) : client.getCheckpoint(...args) } });
    await continueSave(view); await playable(view);
    failNext = true; power(view); fireEvent.click(view.getByRole('button', { name: 'Restart game' }));
    await view.findByRole('button', { name: 'Retry' });
    fireEvent.click(view.getByRole('button', { name: 'Retry' }));
    expect(await view.findByRole('button', { name: CONTINUE })).toBeTruthy();
  });
});

describe('on a screen a game was sent to', () => {
  const press = (init = {}, extra = {}) => { const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init }); Object.assign(event, extra); document.body.dispatchEvent(event); return event; };
  it('Escape opens the menu and closes it again, and nothing behind the game hears it', async () => {
    const outside = vi.fn(); window.addEventListener('keydown', outside);
    try {
      const view = setup({ props: { escapeOpensMenu: true } }); await playable(view);
      let event; act(() => { event = press(); });
      expect(view.getByRole('dialog', { name: 'Game menu' })).toBeTruthy(); expect(event.defaultPrevented).toBe(true);
      act(() => { press(); });
      expect(view.queryByRole('dialog', { name: 'Game menu' })).toBeNull();
      expect(outside).not.toHaveBeenCalled(); expect(view.onExit).not.toHaveBeenCalled();
    } finally { window.removeEventListener('keydown', outside); }
  });
  it('leaves Back from a remote, which arrives as a made-up Escape, to the host', async () => {
    const view = setup({ props: { escapeOpensMenu: true } }); await playable(view);
    let event; act(() => { event = press({ bubbles: false }, { __gamepadSynthetic: true }); });
    expect(event.defaultPrevented).toBe(false); expect(view.queryByRole('dialog', { name: 'Game menu' })).toBeNull();
  });
  it('leaves Escape alone on every other page', async () => {
    const view = setup(); await playable(view);
    let event; act(() => { event = press(); });
    expect(event.defaultPrevented).toBe(false); expect(view.queryByRole('dialog', { name: 'Game menu' })).toBeNull();
  });
  it('Exit game leaves once the last save is kept here, when the server cannot be reached and the host allows it', async () => {
    const offline = { ...client, putCheckpoint: async () => ({ status: 'error', code: 'ECHECKPOINTUNAVAILABLE', error: 'Saving is unavailable', httpStatus: null }) };
    const view = setup({ props: { persistence: { userId: env.key.user, persist: true, saveMode: 'battery', checkpoint: { key: env.key, client: offline, journal, variant: 'wasm', leaveWhenKept: true, sendId: 'send-1' } } } });
    await playable(view); view.advance('final'); fireEvent.click(view.getByRole('button', { name: 'Exit emulator' }));
    await waitFor(() => expect(view.onExit).toHaveBeenCalledTimes(1));
    const [kept] = await journal.list(env.key);
    expect(Buffer.from(kept.snapshot).toString()).toBe('state-final'); expect(kept.sendId).toBe('send-1');
  });
});

describe('a new game asked for by the send', () => {
  const persistence = (use = client) => ({ userId: env.key.user, persist: true, saveMode: 'battery', intent: 'new', checkpoint: { key: env.key, client: use, journal, variant: 'wasm', sendId: 'send-1' } });
  const resets = async () => (await env.repository.history(env.key)).filter(head => head.kind === 'reset');
  it('starts at once with no card, and Restart later in the page never starts it anew again', async () => {
    const before = await seed('previous');
    const view = setup({ props: { persistence: persistence() } }); await playable(view);
    expect(view.queryByRole('button', { name: CONTINUE })).toBeNull();
    expect(view.engines[0].restoreCheckpoint.mock.calls[0][0]).toMatchObject({ kind: 'fresh' });
    view.advance('new game');
    fireEvent.click(view.container.querySelector('[data-hotspot-id="power"]'));
    fireEvent.click(view.getByRole('button', { name: 'Restart game' }));
    await waitFor(() => expect(view.engines).toHaveLength(2)); await playable(view);
    expect(Buffer.from(view.engines[1].restoreCheckpoint.mock.calls[0][0].data).toString()).toBe('battery-new game');
    expect(await resets()).toHaveLength(1);
    expect((await env.repository.readRecoveryRevision(env.key, before.revision)).battery.toString()).toBe('battery-previous');
  });
  it('shows a refused start with the older save untouched, and Retry goes on', async () => {
    const before = await seed('previous'); let refuse = true;
    const view = setup({ props: { persistence: persistence({ ...client, resetCheckpoint: (...args) => (refuse
      ? Promise.resolve({ status: 'error', code: 'ECHECKPOINTUNAVAILABLE', error: 'The server cannot be reached' }) : client.resetCheckpoint(...args)) }) } });
    await view.findByText('The server cannot be reached');
    expect(view.engines[0].boot).not.toHaveBeenCalled();
    expect((await env.repository.read(env.key)).revision).toBe(before.revision);
    refuse = false; fireEvent.click(view.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(view.engines).toHaveLength(2)); await playable(view);
    expect(await resets()).toHaveLength(1);
  });
});
