/**
 * What every IProductLookup must do, whichever product database it asks.
 *
 * Each rule takes `make(world)`, which builds an adapter over a database that
 * holds exactly `world.products` (keyed by barcode, in the plain words of
 * PRODUCT below), or over one that cannot be reached when `world.down` is set.
 * The factory turns the world into that database's own answers.
 */
import assert from 'node:assert/strict';

/** One packaged food as its label reads. It states no sodium and no cholesterol. */
export const PRODUCT = Object.freeze({
  name: 'PEANUT BUTTER SPREAD', brand: 'Sample Foods', grams: 32,
  calories: 190, protein: 7, carbs: 8, fat: 16, fiber: 2, sugar: 3,
});
export const BARCODE = '012345678905';
const world = (extra = {}) => ({ products: { [BARCODE]: PRODUCT }, down: false, ...extra });

const REQUIRED = ['brand', 'imageUrl', 'name', 'noomColor', 'nutrition', 'nutritionLookup', 'serving', 'upc'];
const NUTRIENTS = ['calories', 'carbs', 'cholesterol', 'fat', 'fiber', 'protein', 'sodium', 'sugar'];

export const productLookupContract = {
  'names its database': async (make) => {
    const { source } = make(world());
    assert.equal(typeof source, 'string');
    assert.ok(source.length > 0);
  },

  'finds a product by barcode, in our words only': async (make) => {
    const lookup = make(world());
    const product = await lookup.lookupByBarcode(BARCODE);
    assert.deepEqual(Object.keys(product).sort(), REQUIRED);
    assert.equal(product.upc, BARCODE);
    assert.equal(product.name, 'Peanut Butter Spread');
    assert.equal(product.brand, 'Sample Foods');
    assert.deepEqual(product.serving, { size: 32, unit: 'g' });
    assert.ok(['green', 'yellow', 'orange'].includes(product.noomColor));
    assert.deepEqual(Object.keys(product.nutrition).sort(), NUTRIENTS);
    const { calories, protein, carbs, fat, fiber, sugar } = product.nutrition;
    assert.deepEqual({ calories, protein, carbs, fat, fiber, sugar }, { calories: 190, protein: 7, carbs: 8, fat: 16, fiber: 2, sugar: 3 });
    assert.equal(product.nutritionLookup.source, lookup.source);
    assert.equal(product.nutritionLookup.servingVerified, true);
  },

  'a nutrient the label does not state is unknown, never zero': async (make) => {
    const product = await make(world()).lookupByBarcode(BARCODE);
    assert.equal(product.nutrition.sodium, null);
    assert.equal(product.nutrition.cholesterol, null);
    assert.deepEqual([...product.nutritionLookup.missing].sort(), ['cholesterol', 'sodium']);
  },

  'a stated zero stays zero': async (make) => {
    const lookup = make(world({ products: { [BARCODE]: { ...PRODUCT, sugar: 0 } } }));
    const product = await lookup.lookupByBarcode(BARCODE);
    assert.equal(product.nutrition.sugar, 0);
    assert.ok(!product.nutritionLookup.missing.includes('sugar'));
  },

  'answers null for a barcode the database does not have': async (make) => {
    const lookup = make(world());
    assert.equal(await lookup.lookupByBarcode('000000000000'), null);
    assert.equal(await lookup.lookupByBarcode('000000000000', { strict: true }), null);
  },

  'a database that cannot be reached answers null, and throws when strict': async (make) => {
    const lookup = make(world({ down: true }));
    assert.equal(await lookup.lookupByBarcode(BARCODE), null);
    await assert.rejects(lookup.lookupByBarcode(BARCODE, { strict: true }));
  },
};
