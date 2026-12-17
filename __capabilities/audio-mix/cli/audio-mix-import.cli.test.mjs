import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { buildProposal, run } from './audio-mix-import.cli.mjs';

const devices = {
  devices: {
    'screen-a': { type: 'linux-pc' },
    'screen-b': { type: 'android-tablet', volume: { provider: 'x' } },
    'screen-c': { type: 'linux-pc' },
    'sensor-a': { type: 'camera' },
  },
};

describe('buildProposal', () => {
  const proposal = buildProposal({
    screens: [
      { name: 'one', yaml: { websocket: { guardrails: { device: 'screen-a' } }, volume: { defaultMaster: 0.5, rangeDb: 40 } } },
      { name: 'two', yaml: { websocket: { guardrails: { device: 'screen-x' } } } },
    ],
    fitness: { menu_music: { volume: 0.03 } },
    fitnessDevice: 'screen-c',
    devices,
  });

  it('proposes a device mix for each screen and the fitness device', () => {
    expect(proposal.devices['screen-a'].mix).toMatchObject({ defaults: { master: 50 }, locks: [] });
    expect(proposal.devices['screen-c'].mix.defaults).toEqual({ master: 100, video: 90, music: 90, background: 25, effects: 100, games: 60 });
    expect(proposal.apps.fitness.audio.mix.channels).toEqual(['video', 'music', 'background', 'effects', 'games']);
  });

  it('accounts for every device in devices.yml', () => {
    expect(proposal.skipped.map((s) => s.deviceId).sort()).toEqual(['screen-b', 'sensor-a']);
    expect(proposal.notes['screen-b'].join(' ')).toMatch(/phoneVolume: output/);
  });

  it('flags a screen whose device is not in devices.yml', () => {
    expect(proposal.notes['screen-x'].join(' ')).toMatch(/not in devices\.yml/);
  });

  it('includes the household defaults file', () => {
    expect(proposal.household.defaults).toMatchObject({ master: 70, background: 30 });
  });
});

describe('run', () => {
  it('reads only the given paths, prints YAML and writes nothing', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'mix-import-'));
    mkdirSync(path.join(dir, 'screens'));
    writeFileSync(path.join(dir, 'screens', 'one.yml'), yaml.dump({ websocket: { guardrails: { device: 'screen-a' } }, volume: { fixed: true } }));
    writeFileSync(path.join(dir, 'devices.yml'), yaml.dump(devices));
    const before = readdirSync(dir).sort();
    const out = [];
    const code = run(['--screens', path.join(dir, 'screens'), '--devices', path.join(dir, 'devices.yml')], { write: (s) => out.push(s) });
    expect(code).toBe(0);
    const parsed = yaml.load(out.join(''));
    expect(parsed.devices['screen-a'].mix).toEqual({ defaults: { master: 100, video: 100, music: 100, background: 100, effects: 100, games: 100, instrument: 100, voice: 100 }, locks: ['master'] });
    expect(readdirSync(dir).sort()).toEqual(before);
  });

  it('usage error without inputs', () => {
    const err = [];
    expect(run([], { write: () => {}, writeError: (s) => err.push(s) })).toBe(2);
    expect(err.join('')).toMatch(/usage/);
  });
});
