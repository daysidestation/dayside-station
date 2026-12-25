import { IProductLookup } from '../../application/nutrition/ports/IProductLookup.mjs';
import { normalizeProductNutrition } from './normalizeProductNutrition.mjs';
import { normalizeProductName } from '../../../portable/contracts/health/productName.mjs';

const API = 'https://world.openfoodfacts.org/api/v0/product';

/** Open Food Facts: a free product database that needs no account. */
export class OpenFoodFactsProductLookup extends IProductLookup {
  #httpClient; #colorFor; #imageFallback; #logger;

  constructor({ httpClient, colorFor, imageFallback = () => null, logger = console }) {
    super();
    this.#httpClient = httpClient; this.#colorFor = colorFor; this.#imageFallback = imageFallback; this.#logger = logger;
  }

  get source() { return 'openfoodfacts'; }

  async lookupByBarcode(upc, { strict = false } = {}) {
    try {
      const response = await this.#httpClient.get(`${API}/${upc}.json`, {
        headers: { 'User-Agent': 'DaysideStation/1.0 (nutribot)' },
        ...(strict ? { timeout: 3500 } : {}),
      });
      if (!response.ok) {
        if (strict && response.status !== 404) throw new Error(`Open Food Facts HTTP ${response.status}`);
        this.#logger.debug?.('upc.off.httpError', { upc, status: response.status });
        return null;
      }
      const data = response.data;
      if (data.status !== 1 || !data.product) {
        this.#logger.debug?.('upc.off.notFound', { upc, status: data.status });
        return null;
      }
      const p = data.product;
      const { nutrition, serving, nutritionLookup } = normalizeProductNutrition(p);
      return {
        upc,
        // Names arrive as printed on the pack, often in capitals; normalize once here.
        name: normalizeProductName(p.product_name || p.product_name_en) || 'Unknown Product',
        brand: p.brands || null,
        imageUrl: p.image_url || p.image_front_url || this.#imageFallback(upc),
        noomColor: serving.unit === 'g' ? this.#colorFor(nutrition, p.categories_tags || [], serving.size) : 'yellow',
        serving,
        nutritionLookup,
        nutrition,
      };
    } catch (error) {
      this.#logger.debug?.('upc.off.error', { upc, error: error.message });
      if (strict) throw error;
      return null;
    }
  }
}
