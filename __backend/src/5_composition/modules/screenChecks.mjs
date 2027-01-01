/**
 * Wires ScreenChecks and starts it in the prod container only: a dev backend reads the same devices.yml and would work
 * the same screens. Elsewhere it only answers what was found.
 */
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import { YamlScreenCheckStore } from '#adapters/persistence/yaml/YamlScreenCheckStore.mjs';
import { BuildMetadataSource } from '#adapters/runtime/BuildMetadataSource.mjs';
import { faultsScript } from '#adapters/devices/pageHands.mjs';
import { SCREEN_CHECK_PAGES } from '#apps/devices/screenCheckPages.mjs';
import { ScreenChecks } from '#apps/devices/services/ScreenChecks.mjs';

export function createScreenChecks({ isDocker, enableScheduler, folder, timezone, scheduler = new NodeApplicationScheduler(), logger = console, ...deps }) {
  const metadata = new BuildMetadataSource();
  const checks = new ScreenChecks({ ...deps, scheduler, logger, faultsScript, pages: SCREEN_CHECK_PAGES, store: new YamlScreenCheckStore({ folder }),
    pause: ms => scheduler.wait(ms), build: () => metadata.summary({ bakedOnly: true }).commit,
    hour: () => Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: timezone() || undefined }).format(new Date())) });
  if (isDocker && enableScheduler) checks.start();
  else logger.info?.('screen-checks.skipped', { reason: 'not the prod container' });
  return checks;
}
