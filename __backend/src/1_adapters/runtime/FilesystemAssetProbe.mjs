import { fileExists, readTextFromPath } from '#system/utils/FileIO.mjs';
export class FilesystemAssetProbe {
  exists = (assetPath) => fileExists(assetPath);
  readJson = (assetPath) => JSON.parse(readTextFromPath(assetPath));
}
