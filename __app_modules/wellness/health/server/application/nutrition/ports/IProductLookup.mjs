/**
 * Finds a packaged food by its barcode in one outside product database.
 *
 * `lookupByBarcode(barcode, { strict })` answers a product, or null when the
 * database has no such barcode. When the database cannot be reached it
 * answers null, unless `strict` is set, in which case it throws: a caller
 * that must tell "not there" from "could not ask" sets `strict`.
 *
 * A product is in our words, never the database's:
 *   upc, name, brand, imageUrl, noomColor (green | yellow | orange),
 *   serving { size, unit }, nutrition { calories, protein, carbs, fat, ... },
 *   nutritionLookup { source, missing, warnings, conflicts, servingVerified, ... }
 * A nutrient the database does not state is null, never 0.
 * The shared rules are in tests/IProductLookup.contract.mjs.
 */
export class IProductLookup {
  /** A short name for this database, used in logs and as `nutritionLookup.source`. */
  get source() { throw new Error('IProductLookup.source not implemented'); }
  async lookupByBarcode(_barcode, _options) { throw new Error('IProductLookup.lookupByBarcode not implemented'); }
}
