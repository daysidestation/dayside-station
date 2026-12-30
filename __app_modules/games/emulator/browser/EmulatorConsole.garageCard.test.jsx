import React from 'react';
import { webcrypto, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { EmulatorConsole } from './EmulatorConsole.jsx';
import { createEmulatorCheckpointHarness, createMemoryCheckpointJournal } from '../../../../tests/_lib/emulatorCheckpointHarness.mjs';
import { createCheckpointClient, checkpointDigest } from './core/checkpointClient.js';

// The garage arcade's start card, whole: the owner decided that it stays as it was before games could be sent to
// screens. This file passed on that older console as it stands here.
const bytes = (text) => new Uint8Array(Buffer.from(text));
const pad = { buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), axes: [0, 0], connected: true, index: 0, id: 'pad', mapping: 'standard' };
let env, client, originalCrypto;
beforeEach(() => {
  originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
  env = createEmulatorCheckpointHarness(); client = createCheckpointClient({ fetchImpl: env.fetchImpl });
  pad.buttons.forEach((button) => { button.pressed = false; });
});
afterEach(async () => { cleanup(); await new Promise((done) => setTimeout(done, 20)); env.cleanup(); Object.defineProperty(globalThis, 'crypto', originalCrypto); });

async function save({ snapshot = 'moment', battery = 'in-game save' } = {}) {
  const { head, provenance } = (await client.getCheckpoint(env.key)).data;
  const put = await client.putCheckpoint(env.key, { expectedRevision: head?.revision ?? null, provenance, captureId: randomUUID(), sessionId: randomUUID(),
    sequence: 1, snapshot: bytes(snapshot), battery: bytes(battery) });
  expect(put.status).toBe('ok');
  return put.data.head;
}
/** `answer` changes what the server says of the saved game. */
function garage({ answer = (data) => data } = {}) {
  const restored = [];
  const read = async (...args) => { const result = await client.getCheckpoint(...args); return { ...result, data: answer(result.data) }; };
  let volume = 0;
  const createEngine = () => ({ boot: vi.fn(async () => {}), pause() {}, resume() {}, destroy() {}, setProgressPlayable() {},
    captureState: () => bytes('later'), captureSave: () => bytes('later'), setVolume: (value) => { volume = value; }, getEjsVolume: () => volume,
    confirmFirstFrame: async () => true,
    async restoreCheckpoint(resume) {
      restored.push([resume.kind, resume.data && Buffer.from(resume.data).toString()]);
      return { status: 'ok', verified: true, provenance: this.provenance, artifactHash: resume.data ? await checkpointDigest(resume.data) : null };
    } });
  const view = render(<EmulatorConsole startCard="save-first"
    game={{ id: env.key.gameId, system: env.key.system, title: 'Example Quest', coverUrl: '/cover', romUrl: '/rom', presentation: {} }}
    engineConfig={{ core: 'gb', pathtodata: '/engine/' }} nowPlaying={{ name: 'Child A', avatarSrc: '/a.png' }}
    governanceGate={{ mode: 'open', isPlayable: () => true, getStatus: () => ({ state: 'playing' }), onChange: () => () => {} }}
    persistence={{ userId: env.key.user, persist: true, saveMode: 'battery', checkpoint: { key: env.key, client: { ...client, getCheckpoint: read }, journal: createMemoryCheckpointJournal(), variant: 'wasm' } }}
    getGamepads={() => [pad]} factories={{ checkGameFile: async () => {}, createEngine, createClip: () => ({}),
      createMixer: ({ setGameVolume }) => ({ stopMusic() {}, playMusic() {}, playCue() {}, muteBus() {}, setBusVolume: (bus, value) => { if (bus === 'game') setGameVolume(value); } }),
      createSession: ({ engine, engineConfig }) => ({ start: async () => { engine.provenance = engineConfig.checkpointProvenance; await engine.boot(); await engineConfig.afterBoot?.(engine); return {}; },
        destroy() {}, getGameState: () => ({}), runActions() {} }) }}
    autosaveSeconds={0} showInputActivity={false} onExit={() => {}} />);
  return { ...view, restored };
}

it('has these words in this order, and nothing else', async () => {
  const { createdAt } = await save();
  const view = garage();
  const card = await view.findByRole('dialog', { name: 'Choose your saved game' });
  const lines = ['Continue your save', `Back to where you stopped · ${new Date(createdAt).toLocaleString()}`, 'Exit game'];
  expect([...card.querySelectorAll('button')].map((button) => button.textContent)).toEqual(lines);
  expect(card.textContent).toBe(lines.join(''));
  expect(card.querySelector('img')).toBeNull();
  await waitFor(() => expect(document.activeElement?.textContent).toBe('Continue your save'));
});

it('A pressed without reading opens the in-game save', async () => {
  await save();
  const view = garage();
  await waitFor(() => expect(document.activeElement?.textContent).toBe('Continue your save'));
  await new Promise((done) => setTimeout(done, 60)); // the pad is read each frame; what it held before counts for nothing
  pad.buttons[0].pressed = true;
  await waitFor(() => expect(view.restored).toEqual([['battery', 'in-game save']]));
});

it('the second choice opens the moment they stopped at', async () => {
  await save();
  const view = garage();
  fireEvent.click(await view.findByRole('button', { name: /^Back to where you stopped · / }));
  await waitFor(() => expect(view.restored).toEqual([['state', 'moment']]));
});

it('says nothing of who played or who sent it, and offers no way back', async () => {
  await save();
  const view = garage({ answer: (data) => ({ ...data, restorePoint: { revision: 'r', at: '2026-01-02T03:04:05.000Z', actorName: 'Adult A', resumes: 'moment' },
    lastPlayedAt: '2026-01-02T03:04:05.000Z', lastDevice: { name: 'Den TV' } }) });
  const card = await view.findByRole('dialog', { name: 'Choose your saved game' });
  expect(card.textContent).not.toMatch(/Adult A|Den TV|Child A|Last played/);
  expect(card.querySelectorAll('button')).toHaveLength(3);
});

it.each(['recover', 'import', 'baseline'])('opens the in-game save with no card for a copy that was put there by %s', async (kind) => {
  await save();
  const view = garage({ answer: (data) => ({ ...data, head: { ...data.head, kind, oneCapture: true } }) });
  await waitFor(() => expect(view.restored).toEqual([['battery', 'in-game save']]));
  expect(view.queryByRole('dialog', { name: 'Choose your saved game' })).toBeNull();
});
