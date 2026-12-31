import { publishedHttp, publishedNonHttp } from '#composition/access/catalogEvidence.mjs';
import express from 'express';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { createHouseholdMembershipRoutes } from '#composition/access/householdMembership.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { inventory } from '#composition/access/operationInventory.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { ConfigService } from '#system/config/ConfigService.mjs';
import { legacyCredentialHousehold } from '#composition/access/browserCutover.mjs';
import { registerPagedMediaToc } from '../../../__app_modules/media/media-library/server/agent-registration.mjs';
import { AgentOrchestrator } from '../../../__capabilities/agent-runtime/server/application/AgentOrchestrator.mjs';
import { mountAgentHttp } from '../../../__capabilities/agent-runtime/server/api/mountAgentHttp.mjs';
import { KomgaClient } from '../../../__capabilities/content-catalog/server/adapters/providers/readable/komga/KomgaClient.mjs';

// The two-household installation must refuse credentials without a household.
// Inspect the real single-household registration without a listener, AI or library.
function mountMagazineAgent(app) {
  const configService = new ConfigService({
    households: { default: {} },
    services: { komga: { default: 'http://127.0.0.1:9' } },
    auth: { households: { default: { komga: { token: 'fixture' } } } },
  });
  configService.setLegacyCredentialHousehold(legacyCredentialHousehold(configService.getAllHouseholdIds()));
  const logger = {};
  const orchestrator = new AgentOrchestrator({ logger, agentRuntime: {}, createTurnId: () => 'unused' });
  registerPagedMediaToc({ configService, agentOrchestrator: orchestrator, KomgaClient, logger,
    aiGateway: {}, dataService: {}, httpClient: {} });
  for (const { id: agentId } of orchestrator.list()) {
    mountAgentHttp(app, { orchestrator, agentId, mountPath: '/api/v1/agents', wireFormat: 'native', logger });
  }
}

// Scoped sign-in also replaces the profile-based membership editor.
export async function captureUnscoped() {
  const catalog = new ActionCatalog();
  const { mounted, opaque, registrations } = await captureExpressAssembly({
    Router: express.Router, catalog,
    policyRuntime: () => ({ runtime: { catalog }, primary: 'default', enforce: true }),
    assemble() {
      const admin = express.Router();
      createHouseholdMembershipRoutes({ householdId: 'default', authorize: async () => ({ allowed: false }) }).mount(admin);
      const app = express().use('/api/v1/admin', admin);
      mountMagazineAgent(app);
      return app;
    },
  });
  const { rows } = inventory({ mounted, opaque, registrations });
  const manifests = loadContractManifests(['__capabilities/iam', '__capabilities/agent-runtime']);
  const compiled = compileContracts({ catalog, manifests, rows, absent: 'skip' });
  if (compiled.issues.length) throw new Error('Invalid single-household contracts: ' + JSON.stringify(compiled.issues));
  return { mounted, opaque, registrations: catalog.inventory(), published: publishedHttp(catalog.openApi()),
    publishedNonHttp: publishedNonHttp(catalog) };
}
