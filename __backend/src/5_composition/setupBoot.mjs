import { createServer } from 'node:http';
import path from 'node:path';
import { isEmptyInstall } from '#system/boot/emptyInstall.mjs';
import { NewHouseholdFiles } from '#adapters/auth/NewHouseholdFiles.mjs';
import { NodeAuthenticationPrimitives } from '#adapters/auth/NodeAuthenticationPrimitives.mjs';
import { YamlSetupClaimStore } from '#adapters/auth/YamlSetupClaimStore.mjs';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { HouseholdSetup } from '#apps/auth/HouseholdSetup.mjs';
import { SetupClaims } from '#apps/auth/SetupClaims.mjs';
import { createSetupApp } from '#api/setup/setupApp.mjs';

export { isEmptyInstall };

const dataServiceFor = dataDir => new DataService({ configService: { getDataDir: () => dataDir } });

export function createHouseholdSetup(dataDir) {
  const dataService = dataServiceFor(dataDir);
  const authentication = new NodeAuthenticationPrimitives();
  return new HouseholdSetup({
    files: new NewHouseholdFiles({ dataDir }), authentication,
    setupClaims: new SetupClaims({ store: new YamlSetupClaimStore({ dataService }), authentication }),
  });
}

/**
 * Serve the setup page until a household exists, then release the port and
 * resolve. Also resolves when files are copied into the folder meanwhile.
 */
export async function serveSetup({ dataDir, repoRoot, port, host = '0.0.0.0', watchMs = 3000, onListening = null }) {
  let finish;
  const finished = new Promise(resolve => { finish = resolve; });
  const app = createSetupApp({
    setup: createHouseholdSetup(dataDir), frontendPath: path.join(repoRoot, 'frontend', 'dist'), onCreated: finish,
  });
  const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  console.log(`[Setup] ${dataDir} is empty. Serving setup only, on port ${server.address().port}. If this station already has a household, its data folder is missing.`);
  onListening?.(server);
  const watch = setInterval(() => { if (!isEmptyInstall(dataDir)) finish(); }, watchMs);
  await finished;
  clearInterval(watch);
  await new Promise(resolve => {
    server.close(resolve);
    server.closeIdleConnections();
    setTimeout(() => server.closeAllConnections(), 1500).unref();
  });
  // The container sets TZ from system.yml at start, before this file existed.
  const { timezone } = dataServiceFor(dataDir).system.read('config/system') ?? {};
  if (timezone && !process.env.TZ) process.env.TZ = timezone;
}
