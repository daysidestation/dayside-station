import { resolvePreset } from '../domain/presetResolver.mjs';
const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/** Expands the installed Art preset on an otherwise valid screen config. */
export function createArtScreenPresetEnricher({ repository, logger = console }) {
  return async (config, screenId) => {
    const { presets, defaults, frames } = await repository.getArtmodeConfig();
    const collections = await repository.getArtCollections();
    const presetKey = config.screensaver.preset;
    const known = hasOwn(presets, presetKey) || hasOwn(collections, presetKey);
    if (!known) {
      logger.warn?.('screens.preset.unknown', { screenId, preset: presetKey });
    }
    config.screensaver.props = resolvePreset(
      presets,
      presetKey,
      config.screensaver.props || {},
      { defaults, frames, collections },
    );
  };
}
