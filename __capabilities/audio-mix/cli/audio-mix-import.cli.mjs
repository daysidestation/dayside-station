#!/usr/bin/env node
/**
 * audio-mix-import: PROPOSE the audio-mix config that reproduces today's
 * loudness, for the owner to review and apply. It reads only the files it is
 * given and writes nothing; the proposal goes to stdout.
 *
 *   node __capabilities/audio-mix/cli/audio-mix-import.cli.mjs \
 *     --screens <dir of screen YAMLs> \
 *     [--fitness <fitness config.yml> --fitness-device <deviceId>] \
 *     [--devices <devices.yml>] [--no-safety-triggers]
 *
 * Stage the inputs out of the data directory first (read-only), e.g.
 *   docker exec <container> sh -c 'cat data/household/screens/<screen>.yml' > <dir>/<screen>.yml
 *
 * Output (YAML): `household` (a proposed `household/audio/mix.yml`),
 * `devices.<deviceId>.mix` (add beside that device's `volume:` in
 * `household/hardware/devices.yml`), `apps.fitness.audio.mix` (the fitness
 * config's `audio.mix`), `notes` per device/app, and `skipped` (every other
 * device in devices.yml, with the reason).
 *
 * Reference: __docs/reference/audio-mix.md
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import yaml from 'js-yaml';
import { readDirectory, readTextFromPath } from '#system/utils/FileIO.mjs';
import { DEFAULT_CHANNEL_LEVELS } from '../../../shared/contracts/audio-mix/channels.mjs';
import { DEFAULT_RANGE_DB, DEFAULT_STEP } from '../../../shared/contracts/audio-mix/levels.mjs';
import { proposeScreenMix } from './importers/screens.mjs';
import { proposeFitnessMix } from './importers/fitness.mjs';

const USAGE = `usage:
  audio-mix-import --screens <dir> [--fitness <file> --fitness-device <deviceId>] [--devices <file>] [--no-safety-triggers]
  Prints a YAML proposal. Reads only the paths given; writes nothing.`;

function parse(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    if (key.startsWith('no-')) { options[key] = true; continue; }
    options[key] = argv[i + 1];
    i++;
  }
  return options;
}

const pushNote = (notes, key, note) => { (notes[key] ??= []).push(note); };

/**
 * @param {{screens?: {name: string, yaml: object}[], fitness?: object|null, fitnessDevice?: string|null,
 *   devices?: object|null, safetyTriggers?: string[]}} input
 */
export function buildProposal({ screens = [], fitness = null, fitnessDevice = null, devices = null, safetyTriggers } = {}) {
  const proposal = {
    household: { curve: { kind: 'db', rangeDb: DEFAULT_RANGE_DB }, step: DEFAULT_STEP, defaults: { ...DEFAULT_CHANNEL_LEVELS } },
    devices: {},
    apps: {},
    notes: {},
    skipped: [],
  };
  const known = devices?.devices && typeof devices.devices === 'object' ? devices.devices : null;
  const covered = new Set();

  for (const { name, yaml: screenYaml } of screens) {
    const p = proposeScreenMix(screenYaml);
    const key = p.deviceId ?? `screen:${name}`;
    p.notes.forEach((n) => pushNote(proposal.notes, key, `[screen ${name}] ${n}`));
    if (!p.deviceId) continue;
    if (known && !Object.hasOwn(known, p.deviceId)) {
      pushNote(proposal.notes, key, `[screen ${name}] device id not in devices.yml: the server answers 404 for its mix until it is added`);
    }
    if (proposal.devices[p.deviceId]) {
      pushNote(proposal.notes, key, `[screen ${name}] a second screen names this device; the first proposal is kept`);
      continue;
    }
    proposal.devices[p.deviceId] = { mix: p.mix };
    covered.add(p.deviceId);
  }

  if (fitness) {
    const f = proposeFitnessMix(fitness, safetyTriggers ? { safetyTriggers } : {});
    proposal.apps.fitness = { audio: { mix: f.app } };
    f.notes.forEach((n) => pushNote(proposal.notes, 'fitness', n));
    if (fitnessDevice) {
      if (proposal.devices[fitnessDevice]) pushNote(proposal.notes, fitnessDevice, 'also a screen: the fitness defaults replace the screen proposal');
      proposal.devices[fitnessDevice] = { mix: { defaults: f.device.defaults, locks: [] } };
      covered.add(fitnessDevice);
      if (known && !Object.hasOwn(known, fitnessDevice)) pushNote(proposal.notes, fitnessDevice, 'fitness device id not in devices.yml');
    } else {
      pushNote(proposal.notes, 'fitness', 'no --fitness-device given: device defaults not placed on a device');
    }
  }

  for (const [deviceId, device] of Object.entries(known ?? {})) {
    if (device?.volume && typeof device.volume === 'object') {
      pushNote(proposal.notes, deviceId, 'has an Output `volume:` provider: advertises phoneVolume: output (the phone keeps hardware volume)');
    }
    if (covered.has(deviceId)) continue;
    proposal.skipped.push({
      deviceId,
      type: device?.type ?? null,
      reason: 'no screen YAML or app config names this device: no proposal (household defaults apply if an app ever mounts a mix here)',
    });
  }
  return proposal;
}

const readYaml = (file) => yaml.load(readTextFromPath(file));

/** @returns {number} exit code */
export function run(argv, { write = (s) => process.stdout.write(s), writeError = (s) => process.stderr.write(s) } = {}) {
  const o = parse(argv);
  if (!o.screens && !o.fitness) {
    writeError(`${USAGE}\n`);
    return 2;
  }
  const screens = o.screens
    ? readDirectory(o.screens).filter((f) => /\.ya?ml$/.test(f)).sort()
      .map((f) => ({ name: f.replace(/\.ya?ml$/, ''), yaml: readYaml(path.join(o.screens, f)) ?? {} }))
    : [];
  const proposal = buildProposal({
    screens,
    fitness: o.fitness ? readYaml(o.fitness) ?? {} : null,
    fitnessDevice: o['fitness-device'] ?? null,
    devices: o.devices ? readYaml(o.devices) : null,
    safetyTriggers: o['no-safety-triggers'] ? [] : undefined,
  });
  write('# Audio mix migration PROPOSAL. Nothing was written; review, then apply by hand.\n');
  write(yaml.dump(proposal, { lineWidth: 120, noRefs: true, sortKeys: false }));
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  process.exitCode = run(process.argv.slice(2));
}
