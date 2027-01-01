import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { HOUSEHOLD_APP_CONFIGS, HOUSEHOLD_APP_CONFIG_NO_TEMPLATE } from '../../shared/contracts/householdConfig.mjs';
import { ConfigService, loadConfig, validateConfig } from '../../__backend/src/0_system/config/index.mjs';
import { createSetupTemplates } from '../../__backend/src/1_adapters/setup/SetupTemplates.mjs';
import { check } from '../../tools/governance/checkers/configuration.ts';
import { HouseholdMixSettings } from '../../__capabilities/audio-mix/server/adapters/HouseholdMixSettings.mjs';
import { ConfiguredCameraJobRuntimeGateway } from '../../__app_modules/household/camera/server/composition/ConfiguredCameraJobRuntimeGateway.mjs';
import { NewsReporterConfigProjection } from '../../__app_modules/media/newsreporter/server/adapters/NewsReporterConfigProjection.mjs';
import { readExposure } from '../../__capabilities/home-assistant-bridge/server/domain/Exposure.mjs';
import { sharePolicy } from '../../__app_modules/household/share/server/domain/sharePolicy.mjs';

function starterService() {
  const starter = path.resolve('__docs/configuration/starter/data');
  return new ConfigService(validateConfig(loadConfig(starter), starter));
}

it('matches real setup output and accepts a starter household without optional settings', () => {
  const root = path.resolve('__config/templates');
  const setup = createSetupTemplates({ root });
  const rendered = setup.render({ answers: {}, roster: [], groups: [] });
  expect(rendered.issues).toEqual([]);
  const supplied = new Set(rendered.files.map(file => file.path));

  const [out] = check({
    root: process.cwd(), full: false,
    files: new Set([
      ...readdirSync(root, { recursive: true }).map(name => '__config/templates/' + name.split(path.sep).join('/')),
      ...Object.values(HOUSEHOLD_APP_CONFIG_NO_TEMPLATE).map(entry => entry.evidence),
    ]),
    read: file => readFileSync(file, 'utf8'),
  });
  // Only app files have a matching app key. Hardware, screens and system seeds
  // have separate owners and should not inflate the app example count.
  const guided = setup.inventory().filter(file => !file.seedOnly);
  expect(out.discovered.sort()).toEqual(guided.map(file => HOUSEHOLD_APP_CONFIGS[file.app]).sort());
  for (const { app, path: file } of guided) {
    expect(file).toBe(`household/${HOUSEHOLD_APP_CONFIGS[app]}.yml`);
    expect(supplied.has(file)).toBe(true);
  }

  const config = starterService();
  expect(config.getConfigWarnings()).toEqual([]);
  const optional = Object.entries(HOUSEHOLD_APP_CONFIGS)
    .filter(([, rel]) => !supplied.has(`household/${rel}.yml`));
  const omitted = optional.map(([, rel]) => rel).sort();
  expect(Object.keys(HOUSEHOLD_APP_CONFIG_NO_TEMPLATE).sort()).toEqual(omitted);
  expect(out.findings).toEqual([]);
  expect(out.reviewedAbsent.sort()).toEqual(omitted);
  for (const [app] of optional) {
    expect(config.getHouseholdAppConfig(null, app), app).toBeNull();
    expect(config.reloadHouseholdAppConfig(null, app), app).toBeNull();
  }
  expect(config.getConfigWarnings()).toEqual([]);
});

it('leaves device, integration and delivery choices to their owners on a starter household', () => {
  const configService = starterService();
  const camera = new ConfiguredCameraJobRuntimeGateway({configService});
  expect(camera.loadArchivePlan()).toBeNull();
  expect(camera.loadLedgerPlan()).toBeNull();
  expect(new HouseholdMixSettings({configService}).forDevice('unconfigured'))
    .toMatchObject({known:false, configured:false, settings:{curveKind:'db'}});
  expect(new NewsReporterConfigProjection({configService}).all()).toEqual({});
  expect(readExposure(configService.getHouseholdAppConfig(null, 'home-assistant-bridge')))
    .toEqual({gates:[], triggers:[], invalid:[]});
  expect(sharePolicy(configService.getHouseholdAppConfig(null, 'share')))
    .toMatchObject({defaultTarget:'phone', targets:[]});
});
