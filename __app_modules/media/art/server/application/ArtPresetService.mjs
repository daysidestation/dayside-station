import { resolvePreset } from '../domain/presetResolver.mjs';
const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/** Semantic query for named ArtMode presentation presets. */
export class ArtPresetService {
  constructor({ catalog, artSource }) {
    if (!catalog?.load) throw new Error('ArtPresetService requires catalog');
    if (!artSource?.selectFeatured) throw new Error('ArtPresetService requires artSource');
    this.catalog = catalog;
    this.artSource = artSource;
  }

  selectFeatured(options) { return this.artSource.selectFeatured(options); }

  async isFixedCollection(key) {
    const { collections = {} } = await this.catalog.load();
    const definition = hasOwn(collections, key) && collections[key];
    return !!definition && typeof definition === 'object' && !Array.isArray(definition) && !hasOwn(definition, 'seasonal');
  }

  async getPreset(key) {
    const { presets = {}, defaults = {}, frames = {}, collections = {} } = await this.catalog.load();
    const isPreset = hasOwn(presets, key);
    const isCollection = hasOwn(collections, key);
    // Every home has a black screen, whatever its catalog holds.
    if (!isPreset && !isCollection && key === 'black') return { kind: 'found', value: { black: true, title: 'Black screen' } };
    if (!isPreset && !isCollection) return { kind: 'not_found', key };

    const selected = isPreset ? presets[key] : { collection: key };
    return {
      kind: 'found',
      value: resolvePreset(presets, key, {}, { defaults, frames, collections }),
    };
  }
}

export default ArtPresetService;
