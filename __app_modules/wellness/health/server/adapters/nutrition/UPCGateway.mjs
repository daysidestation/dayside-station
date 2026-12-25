/**
 * UPC Gateway
 * @module adapters/nutribot/UPCGateway
 *
 * Looks a barcode up in each product database in turn (each an
 * IProductLookup) and answers the first product found. Also fetches product
 * images. Without `providers` it uses Open Food Facts, then Nutritionix when
 * credentials are given.
 */

import { createHash } from 'node:crypto';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { OpenFoodFactsProductLookup } from './OpenFoodFactsProductLookup.mjs';
import { NutritionixProductLookup } from './NutritionixProductLookup.mjs';

// Default barcode image fallback
const BARCODE_IMAGE_FALLBACK = (upc) => `https://images.barcodespider.com/upcimage/${upc}.jpg`;

// barcodespider answers an unknown code with one fixed "image coming soon"
// JPEG (4,944 bytes). It passes the magic-byte check, so it is refused by content.
export const PLACEHOLDER_IMAGE_SHA256 = Object.freeze([
  'ab815c08e2dae4cfb52c02471fdbcf5169c853dcfe8b0a05bc87dc877e3af055',
]);

/**
 * @param {Buffer} buffer
 * @param {Iterable<string>} [digests] SHA-256 hex digests of stock "no image" files
 * @returns {boolean} true when the bytes are one of those placeholders
 */
export function isPlaceholderImage(buffer, digests = PLACEHOLDER_IMAGE_SHA256) {
  const known = digests instanceof Set ? digests : new Set(digests);
  return known.has(createHash('sha256').update(buffer).digest('hex'));
}

/**
 * UPC Gateway - looks up products by barcode
 */
export class UPCGateway {
  #httpClient;
  #calorieColorService;
  #providers;
  #logger;
  #placeholderDigests;

  /**
   * @param {Object} deps
   * @param {import('#system/services/HttpClient.mjs').HttpClient} deps.httpClient
   * @param {import('#domains/nutrition/services/CalorieColorService.mjs').CalorieColorService} [deps.calorieColorService]
   * @param {{ appId: string, appKey: string }} [deps.nutritionix] - Nutritionix credentials for fallback lookups
   * @param {import('../../application/nutrition/ports/IProductLookup.mjs').IProductLookup[]} [deps.providers] - product databases, asked in order
   * @param {Object} [deps.logger]
   * @param {string[]} [deps.placeholderDigests] - SHA-256 hex digests of stock "no image" files to refuse (default: PLACEHOLDER_IMAGE_SHA256)
   */
  constructor(deps = {}) {
    if (!deps.httpClient) {
      throw new InfrastructureError('UPCGateway requires httpClient', {
        code: 'MISSING_DEPENDENCY',
        dependency: 'httpClient'
      });
    }
    this.#httpClient = deps.httpClient;
    this.#calorieColorService = deps.calorieColorService;
    this.#logger = deps.logger || console;
    const shared = { httpClient: deps.httpClient, logger: this.#logger, imageFallback: BARCODE_IMAGE_FALLBACK,
      colorFor: (nutrition, categories, grams) => this.#inferNoomColor(nutrition, categories, grams) };
    this.#providers = deps.providers ?? [
      new OpenFoodFactsProductLookup(shared),
      ...(deps.nutritionix?.appId && deps.nutritionix?.appKey ? [new NutritionixProductLookup({ ...shared, ...deps.nutritionix })] : []),
    ];
    this.#placeholderDigests = new Set(deps.placeholderDigests ?? PLACEHOLDER_IMAGE_SHA256);
  }

  /**
   * Look up a product by UPC
   * @param {string} upc - UPC barcode (12-13 digits)
   * @returns {Promise<Object|null>} Product data or null if not found
   */
  async lookup(upc, { strict = false } = {}) {
    this.#logger.debug?.('upc.lookup.start', { upc });

    const normalizedUpc = this.#normalizeUpc(upc);

    try {
      let failure;
      const tryProvider = async action => {
        try { return await action(); }
        catch (error) {
          if (error.status !== 404) failure = error;
          return null;
        }
      };
      for (const provider of this.#providers) {
        const product = await tryProvider(() => provider.lookupByBarcode(normalizedUpc, { strict }));
        if (!product) continue;
        this.#logger.info?.('upc.lookup.found', {
          upc: normalizedUpc,
          source: provider.source,
          name: product.name,
          hasImage: !!product.imageUrl,
        });
        return product;
      }

      if (failure) throw failure;
      this.#logger.info?.('upc.lookup.notFound', { upc: normalizedUpc });
      return null;
    } catch (error) {
      this.#logger.error?.('upc.lookup.error', { upc: normalizedUpc, error: error.message });
      if (strict) throw error;
      return null;
    }
  }

  /**
   * Fetch a product image as bytes, for callers that want to KEEP it.
   *
   * `lookup()` has always returned an `imageUrl` and logged `hasImage: true`,
   * and every caller then dropped it on the floor — the manufacturer's own
   * photo was fetched, reported, and never shown. Downloading belongs here
   * rather than in the use case: the application layer does not do HTTP.
   *
   * NEVER THROWS. A product picture is decoration; a dead CDN link, a timeout,
   * or an HTML error page dressed as a JPEG must cost the food log nothing.
   * A non-image content type is refused rather than stored, because the
   * barcodespider fallback answers a miss with a page, not a 404 — or with
   * its stock "image coming soon" JPEG, which is refused by digest.
   *
   * @param {string} url Absolute http(s) URL, normally `product.imageUrl`.
   * @returns {Promise<Buffer|null>} Image bytes, or null if unusable.
   */
  async fetchImage(url) {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;
    try {
      const buffer = await this.#httpClient.downloadBuffer(url, { timeout: 8000 });
      if (!Buffer.isBuffer(buffer) || buffer.length === 0) return null;
      // Magic bytes, not the declared type: JPEG, PNG, GIF, WEBP (RIFF....WEBP).
      const jpeg = buffer[0] === 0xFF && buffer[1] === 0xD8;
      const png = buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]));
      const gif = buffer.subarray(0, 3).toString('latin1') === 'GIF';
      const webp = buffer.subarray(0, 4).toString('latin1') === 'RIFF'
        && buffer.subarray(8, 12).toString('latin1') === 'WEBP';
      if (!jpeg && !png && !gif && !webp) {
        this.#logger.debug?.('upc.image.notAnImage', { url, bytes: buffer.length });
        return null;
      }
      if (isPlaceholderImage(buffer, this.#placeholderDigests)) {
        this.#logger.info?.('upc.image.placeholder', { url, bytes: buffer.length });
        return null;
      }
      this.#logger.debug?.('upc.image.fetched', { url, bytes: buffer.length });
      return buffer;
    } catch (error) {
      this.#logger.debug?.('upc.image.failed', { url, error: error.message });
      return null;
    }
  }

  /**
   * Infer color classification from nutrition and serving size
   * Uses CalorieColorService if injected, otherwise falls back to inline logic
   * @private
   */
  #inferNoomColor(nutrition, categories, servingGrams = 100) {
    // Use domain service if available
    if (this.#calorieColorService) {
      return this.#calorieColorService.classifyByDensity({
        calories: nutrition.calories,
        servingGrams,
        categories,
      });
    }

    // Fallback: inline logic for backwards compatibility
    const greenCategories = ['vegetables', 'fruits', 'salads', 'leafy'];
    const isGreenCategory = categories.some((cat) => greenCategories.some((g) => cat.toLowerCase().includes(g)));
    if (isGreenCategory) return 'green';

    const grams = Number(servingGrams) || 100;
    const calories = Number(nutrition.calories) || 0;
    const caloriesPerGram = grams > 0 ? calories / grams : 0;

    if (caloriesPerGram < 1.0) return 'green';
    if (caloriesPerGram <= 2.4) return 'yellow';
    return 'orange';
  }

  /**
   * Normalize UPC code
   * @private
   */
  #normalizeUpc(upc) {
    let normalized = String(upc).replace(/\D/g, '');
    if (normalized.length < 12) {
      normalized = normalized.padStart(12, '0');
    }
    return normalized;
  }

  /**
   * Check if a string looks like a UPC barcode
   * @static
   */
  static isUPC(text) {
    if (!text || typeof text !== 'string') return false;
    const digitsOnly = text.replace(/\D/g, '');
    return digitsOnly.length >= 8 && digitsOnly.length <= 14;
  }

  /**
   * Extract UPC from text
   * @static
   */
  static extractUPC(text) {
    if (!text || typeof text !== 'string') return null;
    const match = text.match(/\b\d{8,14}\b/);
    if (match) return match[0];
    const stripped = text.replace(/\D/g, '');
    if (stripped.length >= 8 && stripped.length <= 14) return stripped;
    return null;
  }
}

export default UPCGateway;
