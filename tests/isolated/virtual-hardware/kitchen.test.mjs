// @vitest-environment node
// The virtual kitchen scale, followed through the relay's own gateway into Health's ledger of what was weighed.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { FoodScaleFirmwareGateway } from '#adapters/hardware/firmware/EventBusFirmwareRelayGateways.mjs';
import { createObservationService } from '../../../__app_modules/wellness/health/server/application/nutrition/ScaleObservationService.mjs';
import { createFoodScaleRelay } from '../../../__app_modules/wellness/health/server/scale-relay.mjs';
import { quiet, virtualHouse } from './virtualHouse.mjs';

let house; let relay; let service; let ledger;
beforeEach(async () => {
  house = await virtualHouse();
  ledger = [];
  const placements = {};
  relay = createFoodScaleRelay({ relayGateway: new FoodScaleFirmwareGateway({ eventBus: house.eventBus, config: house.settings.scales }), dayLog: { append: async () => {} }, logger: quiet });
  service = createObservationService({
    scaleGateway: { subscribe: (listener) => house.eventBus.subscribe('food-scale', listener) },
    observationStore: {
      loadPlacements: () => placements, savePlacement: (_user, id, state) => { placements[id] = state; }, updateMany() {}, update() {},
      append: (_user, row) => { const saved = { ...row, id: `${ledger.length}`, status: 'open' }; ledger.push(saved); return saved; },
      findByPlacement: (_user, id) => ledger.filter(({ placementId }) => placementId === id),
    },
    foodLogStore: { findById: async () => null, save: async () => {} }, nutribotContainer: { getFoodLogReview: () => ({ reconcileCapture: async () => ({ success: true }) }) },
    userId: 'olive', clock: () => new Date(house.clock.now()), scheduler: { setTimeout: () => 1, clearTimeout() {} }, logger: quiet,
  });
});
afterEach(async () => { relay.dispose(); service.dispose(); await house.close(); });
const settle = () => new Promise((done) => setTimeout(done, 20));
const weigh = (grams) => { const answer = house.hardware.run({ device: 'scale-kitchen-scale', action: 'weigh', values: { grams } }); expect(answer.refused).toBeUndefined(); };

it('weighs what is put on it once, and is empty again when it is taken off', async () => {
  weigh(180);
  house.clock.pass(10_000);
  await settle();
  expect(ledger).toMatchObject([{ kind: 'weight', value: 180, unit: 'g', scaleId: 'kitchen-scale' }]);
  expect(house.device('scale-kitchen-scale').reading).toBe('180 grams');
  house.hardware.stop();
  expect(house.of('food-scale').at(-1)).toMatchObject({ grams: 0, stable: true });
  weigh(95);
  house.clock.pass(10_000);
  await settle();
  expect(ledger.map(({ value }) => value)).toEqual([180, 95]);
});

it('says nothing while it is disconnected', async () => {
  house.hardware.setFault({ device: 'scale-kitchen-scale', fault: 'disconnected' });
  weigh(180);
  house.clock.pass(10_000);
  expect(house.of('food-scale')).toEqual([]);
});
