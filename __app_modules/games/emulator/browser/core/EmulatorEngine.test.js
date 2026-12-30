import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createEmulatorEngine } from "./EmulatorEngine.js";

function makeFakeInstance(overrides = {}) {
  const heap = new Uint8Array(16);
  return {
    pause: vi.fn(),
    play: vi.fn(),
    setVolume: vi.fn(),
    gameManager: {
      Module: { HEAPU8: heap },
      functions: {
        setCheat: vi.fn(),
        resetCheat: vi.fn(),
        getFrameNum: vi.fn(() => 0),
      },
    },
    ...overrides,
  };
}

function makeFakeWin() {
  const head = {
    children: [],
    appendChild(node) { this.children.push(node); },
  };
  const doc = {
    _byId: {},
    getElementById(id) { return this._byId[id] || null; },
    head,
  };
  return {
    document: doc,
    requestAnimationFrame: (cb) => setTimeout(() => cb(performance.now()), 16),
  };
}

describe('EmulatorEngine boot', () => {
  it('boots, resolves and becomes ready', async () => {
    const instance = makeFakeInstance();
    const load = vi.fn(async (args) => {
      expect(args.player).toBe('#mount');
      expect(args.core).toBe('gb');
      expect(args.romUrl).toBe('rom');
      expect(args.pathtodata).toBe('data/');
      return instance;
    });
    const engine = createEmulatorEngine({ load, win: makeFakeWin() });
    expect(engine.isReady()).toBe(false);
    await engine.boot({ mount: '#mount', romUrl: 'rom', pathtodata: 'data/' });
    expect(engine.isReady()).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('is idempotent: second boot does not re-load', async () => {
    const instance = makeFakeInstance();
    const load = vi.fn(async () => instance);
    const engine = createEmulatorEngine({ load, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });
    expect(load).toHaveBeenCalledTimes(1);
    expect(engine.isReady()).toBe(true);
  });

  it('passes an element mount through as player', async () => {
    const instance = makeFakeInstance();
    const el = { nodeType: 1 };
    const load = vi.fn(async (args) => { expect(args.player).toBe(el); return instance; });
    const engine = createEmulatorEngine({ load, win: makeFakeWin() });
    await engine.boot({ mount: el, romUrl: 'r', pathtodata: 'd/' });
    expect(load).toHaveBeenCalled();
  });
});

describe('EmulatorEngine and a game file it cannot read', () => {
  const booting = (fetchImpl) => {
    const load = vi.fn(async () => makeFakeInstance());
    const engine = createEmulatorEngine({ load, win: { ...makeFakeWin(), fetch: fetchImpl } });
    return { load, boot: engine.boot({ mount: '#m', romUrl: '/rom', pathtodata: 'd/' }) };
  };
  it.each([[404, 'NO_COPY'], [401, 'ROM_REFUSED'], [403, 'ROM_REFUSED']])('says why at once for a %s, without starting the core', async (status, startFailure) => {
    const { load, boot } = booting(async () => ({ ok: false, status }));
    await expect(boot).rejects.toMatchObject({ startFailure });
    expect(load).not.toHaveBeenCalled();
  });
  it.each([
    ['a file that is there', async () => ({ ok: true, status: 200 })],
    ['a server error', async () => ({ ok: false, status: 500 })],
    ['a look that fails', async () => { throw new TypeError('network'); }],
  ])('leaves it to the core for %s', async (_what, fetchImpl) => {
    const { load, boot } = booting(fetchImpl);
    await boot;
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('EmulatorEngine save / resume', () => {
  function makeSaveInstance() {
    const fs = {
      files: {},
      writeFile: vi.fn(function (p, data) { this.files[p] = data; }),
      analyzePath: vi.fn(function (p) { return { exists: p in this.files }; }),
      readFile: vi.fn(function (p) { return this.files[p]; }),
    };
    const gm = {
      Module: { HEAPU8: new Uint8Array(16) },
      functions: { getFrameNum: vi.fn(() => 0) },
      FS: fs,
      getState: vi.fn(() => new Uint8Array([1, 2, 3])),
      loadState: vi.fn(),
      getSaveFile: vi.fn(() => new Uint8Array([7, 7])),
      getSaveFilePath: vi.fn(() => '/saves/game.srm'),
      loadSaveFiles: vi.fn(),
      saveSaveFiles: vi.fn(),
      restart: vi.fn(),
    };
    return { pause: vi.fn(), play: vi.fn(), setVolume: vi.fn(), gameManager: gm };
  }

  async function booted() {
    const instance = makeSaveInstance();
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });
    return { engine, gm: instance.gameManager };
  }

  it('captureState / loadState delegate to gameManager', async () => {
    const { engine, gm } = await booted();
    expect(Array.from(engine.captureState())).toEqual([1, 2, 3]);
    expect(engine.loadState(new Uint8Array([4]))).toBe(true);
    expect(gm.loadState).toHaveBeenCalled();
  });

  it('captureSave reads the .srm; loadSave writes FS then loadSaveFiles', async () => {
    const { engine, gm } = await booted();
    expect(Array.from(engine.captureSave())).toEqual([7, 7]);
    expect(engine.loadSave(new Uint8Array([9, 9]).buffer)).toBe(true);
    expect(gm.FS.writeFile).toHaveBeenCalledWith('/saves/game.srm', expect.any(Uint8Array));
    expect(gm.loadSaveFiles).toHaveBeenCalled();
  });

  it('captureResume / loadResume branch by saveMode', async () => {
    const { engine, gm } = await booted();
    engine.captureResume('battery');
    expect(gm.getSaveFile).toHaveBeenCalled();
    engine.captureResume('state');
    expect(gm.getState).toHaveBeenCalled();
    expect(engine.captureResume('none')).toBeNull();
    engine.loadResume('state', new Uint8Array([1]));
    expect(gm.loadState).toHaveBeenCalled();
    expect(engine.loadResume('none', new Uint8Array([1]))).toBe(false);
  });

  it('restart delegates to gameManager.restart', async () => {
    const { engine, gm } = await booted();
    expect(engine.restart()).toBe(true);
    expect(gm.restart).toHaveBeenCalled();
  });

  it('save/resume methods are inert before boot', () => {
    const engine = createEmulatorEngine({ load: async () => makeSaveInstance(), win: makeFakeWin() });
    expect(engine.captureState()).toBeNull();
    expect(engine.loadState(new Uint8Array([1]))).toBe(false);
    expect(engine.restart()).toBe(false);
  });
});

describe('EmulatorEngine controls', () => {
  let instance, engine;
  beforeEach(async () => {
    instance = makeFakeInstance();
    engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });
  });

  it('pause/resume delegate to instance', () => {
    engine.pause();
    expect(instance.pause).toHaveBeenCalledTimes(1);
    engine.resume();
    expect(instance.play).toHaveBeenCalledTimes(1);
  });

  it('setVolume clamps to 0..1', () => {
    engine.setVolume(0.5);
    expect(instance.setVolume).toHaveBeenLastCalledWith(0.5);
    engine.setVolume(2);
    expect(instance.setVolume).toHaveBeenLastCalledWith(1);
    engine.setVolume(-3);
    expect(instance.setVolume).toHaveBeenLastCalledWith(0);
  });

  it('getHeap returns the live HEAPU8', () => {
    expect(engine.getHeap()).toBe(instance.gameManager.Module.HEAPU8);
  });

  it('setCheat / resetCheat delegate to gameManager.functions', () => {
    engine.setCheat(3, true, 'AB-CD');
    expect(instance.gameManager.functions.setCheat).toHaveBeenCalledWith(3, true, 'AB-CD');
    engine.resetCheat();
    expect(instance.gameManager.functions.resetCheat).toHaveBeenCalledTimes(1);
  });

  it('getFrameNum delegates', () => {
    instance.gameManager.functions.getFrameNum.mockReturnValue(42);
    expect(engine.getFrameNum()).toBe(42);
  });
});

describe('EmulatorEngine guards when not ready', () => {
  it('control methods are safe no-ops; accessors return null', () => {
    const engine = createEmulatorEngine({ load: async () => makeFakeInstance(), win: makeFakeWin() });
    expect(() => engine.pause()).not.toThrow();
    expect(() => engine.resume()).not.toThrow();
    expect(() => engine.setVolume(0.5)).not.toThrow();
    expect(() => engine.setCheat(0, true, 'x')).not.toThrow();
    expect(() => engine.resetCheat()).not.toThrow();
    expect(engine.getHeap()).toBeNull();
    expect(engine.getFrameNum()).toBeNull();
    expect(engine.isReady()).toBe(false);
  });
});

describe('EmulatorEngine waitFrames', () => {
  afterEach(() => vi.useRealTimers());

  it('resolves once the frame counter advances by >= n', async () => {
    vi.useFakeTimers();
    let frame = 100;
    const instance = makeFakeInstance();
    instance.gameManager.functions.getFrameNum = () => frame;
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });

    const p = engine.waitFrames(70);
    let resolved = false;
    p.then(() => { resolved = true; });

    // Not enough frames yet.
    frame = 150;
    await vi.advanceTimersByTimeAsync(50);
    expect(resolved).toBe(false);

    // Cross the threshold (>= 100 + 70).
    frame = 175;
    await vi.advanceTimersByTimeAsync(50);
    expect(await p).toBe(true);
    expect(resolved).toBe(true);
  });

  it('falls back to a time-based delay when getFrameNum is unavailable', async () => {
    vi.useFakeTimers();
    const instance = makeFakeInstance();
    delete instance.gameManager.functions.getFrameNum;
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });

    const p = engine.waitFrames(10);
    let resolved = false;
    p.then(() => { resolved = true; });
    await vi.advanceTimersByTimeAsync(10 * 16 + 5);
    await p;
    expect(resolved).toBe(true);
  });

  it('caps total wait at ~3s even if frames never advance', async () => {
    vi.useFakeTimers();
    const instance = makeFakeInstance();
    instance.gameManager.functions.getFrameNum = () => 100; // never advances
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });

    const p = engine.waitFrames(70);
    let resolved = false;
    p.then(() => { resolved = true; });
    await vi.advanceTimersByTimeAsync(3100);
    expect(await p).toBe(false); // the cap is not success: no frames ran
    expect(resolved).toBe(true);
  });
});

describe('EmulatorEngine destroy', () => {
  it('pauses, removes the loader script, and clears readiness', async () => {
    const instance = makeFakeInstance();
    const win = makeFakeWin();
    // Simulate an injected loader script in the DOM.
    const script = { id: 'ejs-loader', remove: vi.fn() };
    win.document._byId['ejs-loader'] = script;

    const engine = createEmulatorEngine({ load: async () => instance, win });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });
    engine.destroy();

    expect(instance.pause).toHaveBeenCalled();
    expect(script.remove).toHaveBeenCalled();
    expect(engine.isReady()).toBe(false);
    expect(engine.getHeap()).toBeNull();
  });
});

describe('EmulatorEngine confirmFirstFrame (success = observed, not resolved)', () => {
  it('resolves true once the frame counter advances', async () => {
    let frame = 0;
    const instance = makeFakeInstance();
    instance.gameManager.functions.getFrameNum = vi.fn(() => (frame += 1));
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });
    await expect(engine.confirmFirstFrame({ timeoutMs: 500 })).resolves.toBe(true);
  });

  it('resolves false (booted-but-blank) when frames never advance', async () => {
    const instance = makeFakeInstance(); // getFrameNum stays 0
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });
    await expect(engine.confirmFirstFrame({ timeoutMs: 80 })).resolves.toBe(false);
  });

  it('treats a missing frame counter as inconclusive-OK (true)', async () => {
    const instance = makeFakeInstance();
    instance.gameManager.functions.getFrameNum = undefined;
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });
    await expect(engine.confirmFirstFrame({ timeoutMs: 80 })).resolves.toBe(true);
  });

  it('resolves false when not ready', async () => {
    const engine = createEmulatorEngine({ load: async () => makeFakeInstance(), win: makeFakeWin() });
    await expect(engine.confirmFirstFrame({ timeoutMs: 80 })).resolves.toBe(false);
  });
});

describe('EmulatorEngine tapInput', () => {
  it('forwards simulateInput args + return through the tap, and notifies cb', async () => {
    const instance = makeFakeInstance();
    const orig = vi.fn((p, i, v) => `${p}:${i}:${v}`);
    instance.gameManager.functions.simulateInput = orig;
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });

    const seen = [];
    const untap = engine.tapInput((p, i, v) => seen.push([p, i, v]));

    const result = instance.gameManager.functions.simulateInput(0, 8, 1);
    expect(result).toBe('0:8:1');        // original return preserved
    expect(orig).toHaveBeenCalledWith(0, 8, 1); // original still called
    expect(seen).toEqual([[0, 8, 1]]);   // cb saw the input

    untap();
    expect(instance.gameManager.functions.simulateInput).toBe(orig); // restored
  });

  it('never stacks wrappers on re-tap (restores original first)', async () => {
    const instance = makeFakeInstance();
    const orig = vi.fn();
    instance.gameManager.functions.simulateInput = orig;
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });

    const a = [];
    const b = [];
    engine.tapInput(() => a.push(1));
    const untapB = engine.tapInput(() => b.push(1)); // re-tap
    instance.gameManager.functions.simulateInput(0, 0, 1);
    expect(a).toEqual([]);   // first tap was replaced, not stacked
    expect(b).toEqual([1]);
    untapB();
    expect(instance.gameManager.functions.simulateInput).toBe(orig);
  });

  it('a throwing cb never breaks the input path', async () => {
    const instance = makeFakeInstance();
    const orig = vi.fn(() => 'ok');
    instance.gameManager.functions.simulateInput = orig;
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });
    engine.tapInput(() => { throw new Error('boom'); });
    expect(() => instance.gameManager.functions.simulateInput(0, 1, 1)).not.toThrow();
    expect(orig).toHaveBeenCalledWith(0, 1, 1);
  });

  it('returns a no-op untap when simulateInput is unavailable', async () => {
    const instance = makeFakeInstance();
    delete instance.gameManager.functions.simulateInput;
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });
    const untap = engine.tapInput(() => {});
    expect(typeof untap).toBe('function');
    expect(() => untap()).not.toThrow();
  });

  it('guards when not ready', () => {
    const engine = createEmulatorEngine({ load: async () => makeFakeInstance(), win: makeFakeWin() });
    const untap = engine.tapInput(() => {});
    expect(typeof untap).toBe('function');
  });
});

describe('EmulatorEngine claimGamepads', () => {
  // Regression: EmulatorJS 4.2.3 drops the "connected" event for a pad that was
  // already plugged in when the emulator booted (GamepadHandler polls
  // synchronously from its constructor, before .on("connected") is bound), so
  // the pad never lands in gamepadSelection and gamepadEvent discards every
  // input. Observed on the garage kiosk: 628 browser inputs, 0 consumed.
  function withPads(pads, selection) {
    return makeFakeInstance({
      gamepad: { gamepads: pads },
      gamepadSelection: selection,
      updateGamepadLabels: vi.fn(),
    });
  }

  it('assigns an already-connected pad to the first free player slot', async () => {
    const instance = withPads(
      [{ id: '2dc8-2830-8Bitdo SFC30 GamePad', index: 0 }],
      ['', '', '', ''],
    );
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });

    expect(engine.claimGamepads()).toBe(1);
    expect(instance.gamepadSelection[0]).toBe('2dc8-2830-8Bitdo SFC30 GamePad_0');
    expect(instance.updateGamepadLabels).toHaveBeenCalled();
  });

  it('is idempotent — a pad already claimed is not duplicated into a second slot', async () => {
    const instance = withPads(
      [{ id: 'pad', index: 0 }],
      ['pad_0', '', '', ''],
    );
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });

    expect(engine.claimGamepads()).toBe(0);
    expect(instance.gamepadSelection).toEqual(['pad_0', '', '', '']);
  });

  it('claims multiple pads into distinct slots', async () => {
    const instance = withPads(
      [{ id: 'a', index: 0 }, { id: 'b', index: 1 }],
      ['', '', '', ''],
    );
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });

    expect(engine.claimGamepads()).toBe(2);
    expect(instance.gamepadSelection).toEqual(['a_0', 'b_1', '', '']);
  });

  it('refills a port whose controls were restored empty, leaving bound ports alone', async () => {
    const instance = withPads([{ id: 'a', index: 0 }], ['', '', '', '']);
    instance.defaultControllers = { 0: { 8: { value2: 'BUTTON_1' } }, 1: { 8: { value2: 'BUTTON_1' } } };
    instance.controls = { 0: { 8: { value2: 'BUTTON_9' } }, 1: {} };
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });

    engine.claimGamepads();
    expect(instance.controls[0][8].value2).toBe('BUTTON_9');
    expect(instance.controls[1]).toEqual({ 8: { value2: 'BUTTON_1' } });
  });

  it('no-ops (does not throw) when the build never built gamepadSelection', async () => {
    const instance = makeFakeInstance({ gamepad: { gamepads: [{ id: 'a', index: 0 }] } });
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });

    expect(engine.claimGamepads()).toBe(0);
  });

  it('binds each pad on the port it plays, and one that wakes during the game as it comes', async () => {
    const instance = withPads([{ id: 'plain', index: 0 }], ['', '', '', '']);
    instance.controls = { 0: { 3: { value: 13, value2: 'START' } }, 1: { 3: { value: '', value2: 'START' } } };
    instance.gamepad.listeners = { connected: () => { instance.gamepadSelection[1] = 'special_1'; } };
    const win = makeFakeWin();
    const pads = [{ id: 'plain', index: 0, mapping: 'standard' }, null];
    win.navigator = { getGamepads: () => pads };
    const bindPad = vi.fn((pad, port) => { port[3].value2 = pad.id === 'special' ? 'RIGHT_STICK' : 'START'; });
    const engine = createEmulatorEngine({ load: async () => instance, win });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/', bindPad });
    engine.claimGamepads();
    engine.claimGamepads();
    expect(bindPad).toHaveBeenLastCalledWith(pads[0], instance.controls[0]);
    pads[1] = { id: 'special', index: 1, mapping: '' };
    instance.gamepad.listeners.connected({ gamepadIndex: 1 });
    expect(instance.controls[0][3]).toEqual({ value: 13, value2: 'START' });
    expect(instance.controls[1][3].value2).toBe('RIGHT_STICK');
  });

  // The 4.2.3 poller compacts disconnected slots, but dispatches browser indices.
  // Only disconnected already searches for that index. The other listeners subscript the list.
  async function compactPads(initial, version = '4.2.3') {
    const instance = withPads([...initial], ['', '', '', '']);
    instance.ejs_version = version;
    const handler = instance.gamepad;
    const selection = instance.gamepadSelection;
    const key = pad => pad.id + '_' + pad.index;
    const input = vi.fn();
    handler.listeners = {
      connected: event => { selection[selection.indexOf('')] = key(handler.gamepads[event.gamepadIndex]); },
      disconnected: event => {
        const pad = handler.gamepads.find(item => item.index === event.gamepadIndex);
        selection[selection.indexOf(key(pad))] = '';
      },
    };
    for (const name of ['buttondown', 'buttonup', 'axischanged']) {
      handler.listeners[name] = event => input(selection.indexOf(key(handler.gamepads[event.gamepadIndex])), name, event);
    }
    handler.dispatchEvent = function (name, event) { this.listeners[name](event); };
    const original = handler.dispatchEvent;
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/' });
    const dispatch = (name, index) => handler.dispatchEvent(name, { gamepadIndex: index, index: 7, value: 1 });
    const leave = index => {
      dispatch('disconnected', index);
      handler.gamepads.splice(handler.gamepads.findIndex(item => item.index === index), 1);
    };
    return { engine, input, handler, selection, dispatch, leave, original };
  }

  it('keeps the second player after the first leaves, then routes a replacement to its own port', async () => {
    const { engine, input, handler, selection, dispatch, leave } = await compactPads([{ id: 'twin', index: 0 }, { id: 'twin', index: 1 }]);
    expect(engine.claimGamepads()).toBe(2);
    leave(0);
    dispatch('buttondown', 1);
    dispatch('buttonup', 1);
    dispatch('axischanged', 1);
    expect(input.mock.calls.map(([port, name]) => [port, name])).toEqual([[1, 'buttondown'], [1, 'buttonup'], [1, 'axischanged']]);
    expect(input.mock.calls[0][2]).toMatchObject({ index: 7, value: 1 });
    expect(engine.claimGamepads()).toBe(0);
    handler.gamepads.unshift({ id: 'new', index: 0 });
    dispatch('connected', 0);
    expect(selection).toEqual(['new_0', 'twin_1', '', '']);
    leave(1);
    dispatch('buttondown', 0);
    expect(input.mock.calls.at(-1)[0]).toBe(0);
  });

  it('routes a sparse pair by identity even when the wrong array position exists, and ignores stale input', async () => {
    const { engine, input, handler, selection, dispatch, leave } = await compactPads([{ id: 'a', index: 1 }, { id: 'b', index: 2 }]);
    engine.claimGamepads();
    engine.claimGamepads();
    dispatch('buttondown', 1);
    dispatch('buttondown', 2);
    expect(input.mock.calls.map(([port]) => port)).toEqual([0, 1]);
    leave(1);
    dispatch('buttonup', 1);
    dispatch('axischanged', 2);
    expect(input.mock.calls.map(([port]) => port)).toEqual([0, 1, 1]);
    leave(2);
    handler.gamepads.push({ id: 'new', index: 2 });
    dispatch('connected', 2);
    expect(selection).toEqual(['new_2', '', '', '']);
  });

  it('handles a late sparse connection before the first claim and leaves other engine versions alone', async () => {
    const { handler, dispatch, selection } = await compactPads([]);
    handler.gamepads.push({ id: 'late', index: 3 });
    dispatch('connected', 3);
    expect(selection[0]).toBe('late_3');
    const other = await compactPads([], 'future');
    other.engine.claimGamepads();
    expect(other.handler.dispatchEvent).toBe(other.original);
  });

  it('returns 0 before boot (no instance yet)', () => {
    const engine = createEmulatorEngine({ load: async () => makeFakeInstance(), win: makeFakeWin() });
    expect(engine.claimGamepads()).toBe(0);
  });
});

describe('EmulatorEngine picture shader', () => {
  function makeShaderInstance() {
    const files = {};
    return makeFakeInstance({
      config: { shaders: { 'crt-geom.glslp': { shader: { type: 'text', value: 'shaders = 1' } } } },
      enableShader: vi.fn((name) => {
        if (name === 'disabled') { delete files['/shader/shader.glslp']; return; }
        files['/shader/shader.glslp'] = 'shaders = 1\nshader0 = crt-geom.glsl\n';
      }),
      Module: {
        FS: {
          readFile: (path) => {
            if (!(path in files)) { const e = new Error('ENOENT'); throw e; }
            return files[path];
          },
        },
      },
    });
  }

  it('applies a known preset and reads it back out of the core filesystem', async () => {
    const instance = makeShaderInstance();
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    // Before boot there is no instance to configure — must not throw.
    expect(engine.applyShader('crt-geom.glslp')).toBe(false);
    await engine.boot({ mount: {}, romUrl: 'r', pathtodata: '/d', core: 'segaMD' });

    expect(engine.getAppliedShader()).toBeNull();
    expect(engine.applyShader('crt-geom.glslp')).toBe(true);
    expect(instance.enableShader).toHaveBeenCalledWith('crt-geom.glslp');
    // Read-back is the proof the setting took: the call returning is not.
    expect(engine.getAppliedShader()).toContain('crt-geom.glsl');
  });

  it('is a no-op for an absent name, and survives a build without enableShader', async () => {
    const instance = makeShaderInstance();
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: {}, romUrl: 'r', pathtodata: '/d', core: 'segaMD' });
    expect(engine.applyShader(null)).toBe(false);
    expect(instance.enableShader).not.toHaveBeenCalled();

    const bare = makeFakeInstance();
    const e2 = createEmulatorEngine({ load: async () => bare, win: makeFakeWin() });
    await e2.boot({ mount: {}, romUrl: 'r', pathtodata: '/d', core: 'segaMD' });
    expect(e2.applyShader('crt-geom.glslp')).toBe(false);
    expect(e2.getAppliedShader()).toBeNull();
  });

  it('reports failure rather than throwing when the core rejects the preset', async () => {
    const instance = makeFakeInstance({
      config: { shaders: {} },
      enableShader: vi.fn(() => { throw new Error('bad preset'); }),
    });
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: {}, romUrl: 'r', pathtodata: '/d', core: 'segaMD' });
    expect(engine.applyShader('nope.glslp')).toBe(false);
  });
});

describe('EmulatorEngine custom shader binaries', () => {
  function makeBinaryShaderInstance() {
    const files = {};
    return makeFakeInstance({
      config: { shaders: { 'x.glslp': { shader: { type: 'text', value: 'shaders = 5' } } } },
      enableShader: vi.fn(() => { files['/shader/shader.glslp'] = 'shaders = 5'; }),
      Module: {
        FS: {
          mkdir: vi.fn(),
          writeFile: vi.fn((path, data) => { files[path] = data; }),
          readFile: (path) => {
            if (!(path in files)) throw new Error('ENOENT');
            return files[path];
          },
        },
      },
    });
  }

  it('forwards the preset table to the loader at boot', async () => {
    const load = vi.fn(async () => makeFakeInstance());
    const engine = createEmulatorEngine({ load, win: makeFakeWin() });
    const shaders = { 'x.glslp': { shader: { type: 'text', value: 's' } } };
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/', shaders });
    expect(load.mock.calls[0][0].shaders).toBe(shaders);
  });

  it("writes a preset's binary textures into /shader as raw bytes, before enabling it", async () => {
    const instance = makeBinaryShaderInstance();
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const shaders = {
      'x.glslp': { shader: { type: 'text', value: 's' }, binaries: { 'paper-bg.png': bytes } },
    };
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/', shaders });

    expect(engine.applyShader('x.glslp')).toBe(true);
    const { FS } = instance.Module;
    expect(FS.writeFile).toHaveBeenCalledTimes(1);
    expect(FS.writeFile).toHaveBeenCalledWith('/shader/paper-bg.png', bytes);
    // The bytes go in as a Uint8Array, never a string — that is the whole point.
    expect(FS.writeFile.mock.calls[0][1]).toBeInstanceOf(Uint8Array);
    // And they are there before the core reads the preset that references them.
    expect(FS.writeFile.mock.invocationCallOrder[0]).toBeLessThan(instance.enableShader.mock.invocationCallOrder[0]);
    expect(engine.getAppliedShader()).toBe('shaders = 5');
  });

  it('enables a preset that has no binaries without touching the filesystem', async () => {
    const instance = makeBinaryShaderInstance();
    const shaders = { 'x.glslp': { shader: { type: 'text', value: 's' } } };
    const engine = createEmulatorEngine({ load: async () => instance, win: makeFakeWin() });
    await engine.boot({ mount: '#m', romUrl: 'r', pathtodata: 'd/', shaders });
    expect(engine.applyShader('x.glslp')).toBe(true);
    expect(instance.Module.FS.writeFile).not.toHaveBeenCalled();
    expect(instance.enableShader).toHaveBeenCalledWith('x.glslp');
  });
});

describe('protected engine boot', () => {
  it('gates gameplay and unmanaged restores until the coordinator accepts the verified native proof', async () => {
    const { webcrypto } = await import('node:crypto');
    const { checkpointDigest } = await import('./checkpointClient.js');
    const bytes = new Uint8Array([1,2,3,4,5,6,7,8]), hash = await checkpointDigest(bytes, webcrypto);
    const provenance = { romHash: hash, core: { name: 'gambatte', bundleHash: hash, format: 1, variant: 'wasm' } };
    let lastRequest = 0;
    const instance = makeFakeInstance({ getCore: () => 'gambatte' });
    Object.assign(instance.gameManager, { clearEJSResetTimer: vi.fn(), FS: { writeFile: vi.fn(), unlink: vi.fn() }, loadState: vi.fn(), restart: vi.fn() });
    Object.assign(instance.gameManager.Module, {
      _dayside_checkpoint_contract_version: () => 1,
      _dayside_memory_data_v1: () => 256, _dayside_memory_size_v1: () => 512, HEAPU8: new Uint8Array(4096),
      _dayside_enable_checkpoint_protection_v1: () => 1,
      _dayside_restore_last_request_v1: () => lastRequest,
      cwrap: () => (path, id) => { lastRequest = id; return 1; },
    });
    const assets = { bootName: 'verified-game', romFile: { name: 'verified-game.rom' }, paths: { 'gambatte-wasm.data': 'blob:verified' }, provenance, dispose: vi.fn() };
    instance.config = { gameUrl: assets.romFile.name, filePaths: assets.paths, disableDatabases: true };
    const MEMFS = {}; Object.assign(instance.gameManager.FS, { filesystems: { MEMFS }, lookupPath: () => ({ node: { mount: { type: MEMFS, mountpoint: '/' } } }), mkdirTree: vi.fn() });
    instance.gameManager.getSaveFilePath = () => '/data/saves/Gambatte/verified-game.srm';
    const prepareAssets = vi.fn(async () => assets), load = vi.fn(async () => instance);
    const engine = createEmulatorEngine({ load, prepareAssets, win: makeFakeWin(), cryptoImpl: webcrypto });
    await engine.boot({ mount: '#m', romUrl: '/rom', pathtodata: '/engine/', checkpointProvenance: provenance });
    expect(prepareAssets).toHaveBeenCalled(); expect(load.mock.calls[0][0].protectedAssets).toBe(assets);
    expect(engine.getWramBase()).toBe(256);
    engine.resume(); expect(instance.play).not.toHaveBeenCalled();
    expect(engine.loadState(bytes)).toBe(false); expect(engine.restart()).toBe(false);
    const proof = await engine.restoreCheckpoint({ kind: 'state', data: bytes });
    expect(proof).toMatchObject({ status: 'ok', verified: true, artifactHash: hash });
    engine.resume(); expect(instance.play).not.toHaveBeenCalled();
    engine.setProgressPlayable(true); engine.resume(); expect(instance.play).toHaveBeenCalledTimes(1);
    engine.setProgressPlayable(false); engine.resume(); expect(instance.play).toHaveBeenCalledTimes(1);
    engine.destroy(); expect(assets.dispose).toHaveBeenCalled();
  });
});

it('rejects a late boot after destruction and pauses the abandoned instance', async () => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const instance = makeFakeInstance();
  const load = vi.fn(() => pending);
  const engine = createEmulatorEngine({ load, win: makeFakeWin() });
  const boot = engine.boot({ mount: '#m', romUrl: 'old-rom', pathtodata: '/engine/' });
  await vi.waitFor(() => expect(load).toHaveBeenCalled()); engine.destroy(); resolve(instance);
  await expect(boot).rejects.toThrow(/cancel/i);
  expect(engine.isReady()).toBe(false); expect(instance.pause).toHaveBeenCalled();
});

it('rejects a returned instance that actually booted a different verified ROM', async () => {
  const { webcrypto } = await import('node:crypto');
  const { checkpointDigest } = await import('./checkpointClient.js');
  const hash = await checkpointDigest(new Uint8Array([1]), webcrypto);
  const provenance = { romHash: hash, core: { name: 'gambatte', bundleHash: hash, format: 1, variant: 'wasm' } };
  const instance = makeFakeInstance({ getCore: () => 'gambatte', config: { gameUrl: 'a-different-game.rom', disableDatabases: true, filePaths: { 'gambatte-wasm.data': 'blob:verified' } } });
  Object.assign(instance.gameManager, { clearEJSResetTimer() {} });
  Object.assign(instance.gameManager.Module, { _dayside_checkpoint_contract_version: () => 1, _dayside_enable_checkpoint_protection_v1: () => 1, cwrap: () => () => 1 });
  const assets = { bootName: 'expected-game', romFile: { name: 'expected-game.rom' }, paths: { 'gambatte-wasm.data': 'blob:verified' }, provenance, dispose: vi.fn() };
  const engine = createEmulatorEngine({ load: async () => instance, prepareAssets: async () => assets, win: makeFakeWin() });
  await expect(engine.boot({ mount: '#m', romUrl: '/rom', pathtodata: '/engine/', checkpointProvenance: provenance })).rejects.toThrow(/identity|different|match/i);
  expect(engine.isReady()).toBe(false);
});
