/**
 * Audio mix capability composition: the server-held Device Mix per screen.
 *
 * State lives under `household/state/audio-mix/` (devices/<id>.yml and
 * content-trims.yml), written only here. Settings come from the household
 * `audio-mix` config (audio/mix.yml, optional) and each device's `mix:` block
 * in devices.yml. Changes go out on `device-mix:<deviceId>`.
 * Spec: ops docs/superpowers/specs/2026-12-17-audio-mix-capability-design.md.
 */
import { DeviceMixAccess } from './application/DeviceMixAccess.mjs';
import { GetDeviceMix } from './application/usecases/GetDeviceMix.mjs';
import { ApplyMixCommand } from './application/usecases/ApplyMixCommand.mjs';
import { SeedDeviceMix } from './application/usecases/SeedDeviceMix.mjs';
import { DeclareSurface } from './application/usecases/DeclareSurface.mjs';
import { SetContentTrim } from './application/usecases/SetContentTrim.mjs';
import { YamlMixStateRepository } from './adapters/YamlMixStateRepository.mjs';
import { HouseholdMixSettings } from './adapters/HouseholdMixSettings.mjs';
import { EventBusMixPublisher } from './adapters/EventBusMixPublisher.mjs';
import { createMixRouter } from './api/mixRouter.mjs';

/**
 * @param {object} deps
 * @param {object} deps.configService
 * @param {object} deps.eventBus `{ broadcast(topic, payload) }`
 * @param {string|null} [deps.householdId]
 * @param {object} [deps.logger]
 * @param {() => number} [deps.now]
 * @returns {{router: import('express').Router, getDeviceMix: Function, applyMixCommand: Function, seedDeviceMix: Function, declareSurface: Function, setContentTrim: Function}}
 */
export function createAudioMixModule({ configService, eventBus, householdId = null, logger = console, now = () => Date.now() }) {
  const log = logger.child?.({ module: 'audio-mix' }) ?? logger;
  const access = new DeviceMixAccess({
    repository: new YamlMixStateRepository({ basePath: configService.getHouseholdPath('state/audio-mix', householdId), logger: log }),
    settings: new HouseholdMixSettings({ configService, householdId }),
    now,
  });
  // A device with several screens has one mix. Each of its pages asks and listens under its own id.
  const pages = () => Object.entries(configService.getScreenPages?.(householdId) ?? {});
  const forDevice = (useCase) => (input) => useCase.execute({ ...input, deviceId: pages().find(([id]) => id === input?.deviceId)?.[1].pageOf.device ?? input?.deviceId });
  const publisher = new EventBusMixPublisher({ eventBus, logger: log,
    pagesOf: (deviceId) => pages().filter(([, page]) => page.pageOf.device === deviceId).map(([id]) => id) });
  const deps = { access, publisher, logger: log };

  const get = new GetDeviceMix(deps);
  const apply = new ApplyMixCommand(deps);
  const seed = new SeedDeviceMix(deps);
  const declare = new DeclareSurface(deps);
  const trim = new SetContentTrim(deps);

  const getDeviceMix = forDevice(get);
  const applyMixCommand = forDevice(apply);
  const seedDeviceMix = forDevice(seed);
  const declareSurface = forDevice(declare);
  const setContentTrim = forDevice(trim);

  return {
    router: createMixRouter({ getDeviceMix, applyMixCommand, seedDeviceMix, declareSurface, setContentTrim }),
    getDeviceMix, applyMixCommand, seedDeviceMix, declareSurface, setContentTrim,
  };
}

export default createAudioMixModule;
