// __backend/src/5_composition/modules/financeApi.mjs
// Composition wiring for Finance API router(s). Extracted from bootstrap.mjs (Task P2.7-E).

import { createFinanceRouter } from "../api/finance.mjs";
import { FinanceApiService } from "../application/FinanceApiService.mjs";
import { FinanceLayoutService } from '../application/FinanceLayoutService.mjs';
import { DataServiceFinanceLayoutRepository } from '../adapters/persistence/DataServiceFinanceLayoutRepository.mjs';
import { nowMonth, nowTs24 } from '#system/utils/index.mjs';

/**
 * Create finance API router
 * @param {Object} config
 * @param {Object} config.financeServices - Services from createFinanceServices
 * @param {Object} config.configService - ConfigService for household lookup
 * @param {Object} [config.logger] - Logger instance
 * @returns {express.Router}
 */
export function createFinanceApiRouter(config) {
  const {
    financeServices,
    configService,
    logger = console
  } = config;

  const financeService = new FinanceApiService({
    provider: financeServices.financeProvider,
    // These are retained public API compatibility values. Concrete provider
    // naming belongs in composition, not finance application orchestration.
    providerDescriptor: {
      source: 'buxfer',
      adapter: 'buxfer',
      unavailableMessage: 'Buxfer adapter not initialized',
    },
    store: financeServices.financeStore,
    harvestService: financeServices.harvestService,
    compilationService: financeServices.compilationService,
    categorizationService: financeServices.categorizationService,
    payrollService: financeServices.payrollService,
    defaultHouseholdId: () => configService?.getDefaultHouseholdId(),
    currentMonth: nowMonth,
    timestamp: nowTs24,
    logger,
  });

  const layoutService = new FinanceLayoutService(new DataServiceFinanceLayoutRepository(config.dataService));
  return createFinanceRouter({ financeService, layoutService, logger });
}
