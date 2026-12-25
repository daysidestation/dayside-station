import { expect, it } from 'vitest';
import { brokenRules, describePortContract } from '../../../../../../../../tests/_lib/portContract.mjs';
import { BARCODE, productLookupContract } from './IProductLookup.contract.mjs';
import { IProductLookup } from '../IProductLookup.mjs';
import { InMemoryProductLookup } from '../../../../adapters/nutrition/InMemoryProductLookup.mjs';
import { OpenFoodFactsProductLookup } from '../../../../adapters/nutrition/OpenFoodFactsProductLookup.mjs';
import { NutritionixProductLookup } from '../../../../adapters/nutrition/NutritionixProductLookup.mjs';
import { UPCGateway } from '../../../../adapters/nutrition/UPCGateway.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const colorFor = () => 'yellow';
const barcodeOf = (url) => String(url).match(/(\d{8,14})/)?.[1];
const offline = async () => { throw new Error('Provider offline'); };

// Each database answers in its own field names; these turn the plain world into them.
function openFoodFacts({ products, down }) {
  const get = down ? offline : async (url) => {
    const p = products[barcodeOf(url)];
    if (!p) return { ok: true, data: { status: 0 } };
    const stated = { 'energy-kcal': p.calories, proteins: p.protein, carbohydrates: p.carbs, fat: p.fat, fiber: p.fiber, sugars: p.sugar };
    const nutriments = Object.fromEntries(Object.entries(stated).filter(([, value]) => value !== undefined).map(([key, value]) => [`${key}_serving`, value]));
    return { ok: true, data: { status: 1, product: { product_name: p.name, brands: p.brand, serving_size: `2 tbsp (${p.grams} g)`, serving_quantity: p.grams, serving_quantity_unit: 'g', nutriments } } };
  };
  return new OpenFoodFactsProductLookup({ httpClient: { get }, colorFor, logger });
}

function nutritionix({ products, down }) {
  const get = down ? offline : async (url) => {
    const p = products[barcodeOf(url)];
    if (!p) return { ok: false, status: 404, data: { message: 'resource not found' } };
    return { ok: true, data: { foods: [{ food_name: p.name, brand_name: p.brand, serving_weight_grams: p.grams,
      nf_calories: p.calories, nf_protein: p.protein, nf_total_carbohydrate: p.carbs, nf_total_fat: p.fat,
      nf_dietary_fiber: p.fiber, nf_sugars: p.sugar, nf_sodium: null, nf_cholesterol: null }] } };
  };
  return new NutritionixProductLookup({ httpClient: { get }, appId: 'a', appKey: 'k', colorFor, logger });
}

function memory({ products, down }) {
  const ours = Object.fromEntries(Object.entries(products).map(([barcode, p]) => [barcode, {
    name: 'Peanut Butter Spread', brand: p.brand, imageUrl: null, noomColor: 'yellow', serving: { size: p.grams, unit: 'g' },
    nutrition: { calories: p.calories, protein: p.protein, carbs: p.carbs, fat: p.fat, fiber: p.fiber, sugar: p.sugar, sodium: null, cholesterol: null },
    nutritionLookup: { source: 'memory', missing: ['sodium', 'cholesterol'], warnings: [], conflicts: [], servingVerified: true },
  }]));
  return new InMemoryProductLookup({ products: ours, down });
}

describePortContract('IProductLookup', productLookupContract, {
  'Open Food Facts': openFoodFacts,
  Nutritionix: nutritionix,
  'in memory': memory,
});

it('an adapter that passes a database\'s own field names through breaks the contract', async () => {
  class Leaky extends InMemoryProductLookup {
    async lookupByBarcode(upc, options) {
      const product = await super.lookupByBarcode(upc, options);
      return product && { ...product, food_name: product.name, nf_calories: product.nutrition.calories };
    }
  }
  const leaky = (world) => new Leaky({ products: Object.fromEntries(Object.entries(world.products).map(([code]) => [code, { name: 'Peanut Butter Spread' }])), down: world.down });
  expect(await brokenRules(productLookupContract, leaky)).toContain('finds a product by barcode, in our words only');
});

it('an adapter that fills in nothing breaks every rule', async () => {
  const broken = await brokenRules(productLookupContract, () => new IProductLookup());
  expect(broken).toHaveLength(Object.keys(productLookupContract).length);
});

it('the gateway asks each database in turn and answers the first product found', async () => {
  const empty = new InMemoryProductLookup();
  const stocked = memory({ products: { [BARCODE]: { brand: 'Sample Foods', grams: 32, calories: 190 } }, down: false });
  const gateway = new UPCGateway({ httpClient: {}, logger, providers: [empty, stocked] });
  expect((await gateway.lookup(BARCODE)).nutritionLookup.source).toBe('memory');
  expect(await new UPCGateway({ httpClient: {}, logger, providers: [empty] }).lookup(BARCODE)).toBeNull();
});
