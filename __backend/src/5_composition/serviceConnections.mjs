import path from 'node:path';
import { ImmichAccountReader } from '#adapters/setup/ImmichAccountReader.mjs';
import { PlexLibraryReader } from '#adapters/setup/PlexLibraryReader.mjs';
import { YamlServiceConnectionStore } from '#adapters/setup/YamlServiceConnectionStore.mjs';
import { ServiceConnections } from '#apps/setup/ServiceConnections.mjs';

export const CONNECTABLE_SERVICES = Object.freeze([
  Object.freeze({ provider: 'plex', category: 'media' }),
  Object.freeze({ provider: 'immich', category: 'gallery' }),
]);

/** Null for a household outside `household/`, where the credential files have other names. */
export function createServiceConnections({ configService, fetch, timeout }) {
  const householdId = configService.getDefaultHouseholdId();
  if (path.resolve(configService.getHouseholdPath('', householdId)) !== path.resolve(configService.getDataDir(), 'household')) return null;
  return new ServiceConnections({
    store: new YamlServiceConnectionStore({ configService, householdId }),
    readers: { plex: new PlexLibraryReader({ fetch, timeout }), immich: new ImmichAccountReader({ fetch, timeout }) },
  });
}
