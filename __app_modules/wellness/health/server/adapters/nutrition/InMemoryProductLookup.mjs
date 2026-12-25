import { IProductLookup } from '../../application/nutrition/ports/IProductLookup.mjs';

/**
 * Products held in memory, for tests and for trying the barcode flow with no
 * outside database. `products` is keyed by barcode and holds whole products
 * in our words. `down: true` behaves like a database that cannot be reached.
 */
export class InMemoryProductLookup extends IProductLookup {
  #products; #down;

  constructor({ products = {}, down = false } = {}) {
    super();
    this.#products = new Map(Object.entries(products));
    this.#down = down;
  }

  get source() { return 'memory'; }

  async lookupByBarcode(upc, { strict = false } = {}) {
    if (this.#down) {
      if (strict) throw new Error('The product database could not be reached');
      return null;
    }
    const product = this.#products.get(upc);
    return product ? structuredClone({ ...product, upc }) : null;
  }
}
