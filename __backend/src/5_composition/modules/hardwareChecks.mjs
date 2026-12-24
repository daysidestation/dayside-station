/**
 * The hardware checklist (HardwareCheckService) and what it listens to: every message a device or page sends Station,
 * what Station itself publishes, and every log event, matched as `{ log: <name>, data, context }`.
 *
 * The household writes the checklist in `hardware/checks.yml`; the round and its answers are kept in
 * `hardware/check-results.yml`.
 */
import { HardwareCheckService } from '#apps/devices/services/HardwareCheckService.mjs';

const RESULTS = 'hardware/check-results';

export function createHardwareChecks({ eventBus, logDispatcher, dataService, logger = null }) {
  const read = (path) => { try { return dataService.household.read(path) ?? null; } catch { return null; } };
  const service = new HardwareCheckService({ logger, readChecks: () => read('hardware/checks')?.checks,
    store: { load: () => read(RESULTS), save: (value) => dataService.household.write(RESULTS, value) } });
  eventBus.onClientMessage((_clientId, message) => service.observe(message));
  eventBus.subscribePattern(() => true, (payload, topic) => service.observe({ ...payload, topic }));
  logDispatcher.addTransport({ name: 'hardware-checks',
    send: ({ event, data, context }) => service.observe({ log: event, data, context }) });
  return service;
}
