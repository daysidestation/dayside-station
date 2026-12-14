import { createPrintableSheetsRuntime } from '../../../../__capabilities/printable-sheets/server/composition.mjs';
import { normalizeScaleNutribotConfig } from '../../../../__app_modules/wellness/health/server/scale-config.mjs';
import { createPhoneListeningBook } from '../../../../__capabilities/device-dispatch/server/application/PhoneListeningBook.mjs';
import { RegistryMediaPolicyCatalog } from '../../../../__capabilities/content-catalog/server/adapters/RegistryMediaPolicyCatalog.mjs';
import { RegistryPhoneCatalog } from '../../../../__capabilities/content-catalog/server/adapters/RegistryPhoneCatalog.mjs';
import { MediaPolicyGate, rulesFor } from '../../../../__capabilities/content-catalog/server/application/MediaPolicyGate.mjs';

function connectPhoneCatalog({ getPhoneRegistry, contentRegistry, contentIdResolver }, logger) {
  const policyCatalog = new RegistryMediaPolicyCatalog({ contentRegistry, primaryVoiceSource: 'plex' });
  const phoneCatalog = new RegistryPhoneCatalog({ contentRegistry, rulesFor });
  return createPhoneListeningBook({
    getPhoneRegistry, contentIdResolver, listCandidates: phoneCatalog.listCandidates,
    lookupItem: policyCatalog.lookupItem, listTracks: phoneCatalog.listTracks, loadArtwork: phoneCatalog.loadArtwork, logger,
    createGate: () => new MediaPolicyGate({
      labelLookup: policyCatalog.ancestorLabels, playlistMembershipLookup: policyCatalog.playlistItemIds, logger,
    }),
  });
}

export async function createInstalledPrintableSheets({ configService, householdId, rootLogger, phoneCatalog }) {
  const listeningBook = phoneCatalog ? connectPhoneCatalog(phoneCatalog, rootLogger.child({ module: 'phone-catalog' })) : null;
  return createPrintableSheetsRuntime({
    getConfig: (sheetId) => {
      const existing = configService.getHouseholdAppConfig(householdId, 'sheets') || {};
      const book = listeningBook?.config(sheetId);
      if (!book) return existing;
      if (Object.hasOwn(existing.sheets || {}, sheetId)) throw new Error(`Sheet ID "${sheetId}" is declared in both sheets and the phone catalog`);
      return { ...existing, sheets: { ...existing.sheets, [sheetId]: book } };
    },
    rootLogger,
    loadProviders: async () => {
      const { createNutritionProviders } = await import('../../../../__app_modules/wellness/health/server/nutrition-sheets.mjs');
      const { createIconLoader } = await import('#composition/modules/iconLoader.mjs');
      return (sheetsLogger) => ({
        ...createNutritionProviders({
          getScaleConfig: () => normalizeScaleNutribotConfig(
            configService.getHouseholdAppConfig(householdId, 'scales') || {},
          ),
          loadIcon: createIconLoader({ dir: configService.getHouseholdPath('nutrition/icons'), logger: sheetsLogger }),
        }),
        ...listeningBook?.providers,
      });
    },
  });
}
