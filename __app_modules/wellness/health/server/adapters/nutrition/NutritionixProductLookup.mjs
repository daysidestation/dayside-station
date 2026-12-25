import { IProductLookup } from '../../application/nutrition/ports/IProductLookup.mjs';
import { normalizeNutritionixNutrition } from './normalizeProductNutrition.mjs';
import { normalizeProductName } from '../../../portable/contracts/health/productName.mjs';

const API = 'https://trackapi.nutritionix.com/v2/search/item';

/** Nutritionix: a product database that needs an app ID and key. */
export class NutritionixProductLookup extends IProductLookup {
  #httpClient; #appId; #appKey; #colorFor; #imageFallback; #logger;

  constructor({ httpClient, appId, appKey, colorFor, imageFallback = () => null, logger = console }) {
    super();
    if (!appId || !appKey) throw new Error('NutritionixProductLookup requires appId and appKey');
    this.#httpClient = httpClient; this.#appId = appId; this.#appKey = appKey;
    this.#colorFor = colorFor; this.#imageFallback = imageFallback; this.#logger = logger;
  }

  get source() { return 'nutritionix'; }

  async lookupByBarcode(upc, { strict = false } = {}) {
    try {
      const response = await this.#httpClient.get(`${API}?upc=${upc}`, {
        headers: { 'x-app-id': this.#appId, 'x-app-key': this.#appKey },
        ...(strict ? { timeout: 3500 } : {}),
      });
      if (!response.ok || !response.data?.foods?.length) {
        if (strict && !response.ok && response.status !== 404) throw new Error(`Nutritionix HTTP ${response.status}`);
        this.#logger.debug?.('upc.nutritionix.notFound', { upc, status: response.status });
        return null;
      }
      const food = response.data.foods[0];
      const normalized = normalizeNutritionixNutrition(food);
      const { nutrition, serving } = normalized;
      return {
        upc,
        name: normalizeProductName(food.food_name) || 'Unknown Product',
        brand: food.brand_name || null,
        imageUrl: food.photo?.thumb || this.#imageFallback(upc),
        noomColor: serving.unit === 'g' ? this.#colorFor(nutrition, [], serving.size) : 'yellow',
        ...normalized,
      };
    } catch (error) {
      this.#logger.debug?.('upc.nutritionix.error', { upc, error: error.message });
      if (strict) throw error;
      return null;
    }
  }
}
