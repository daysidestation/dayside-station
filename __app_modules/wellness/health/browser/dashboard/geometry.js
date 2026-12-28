import { canSwap, tileTypes } from '../../portable/contracts/health/dashboard.mjs';
import { resolveRows as resolveCatalogRows } from '../../../../../frontend/src/lib/dashboard/geometry.js';

export const catalog = { tileTypes, canSwap };

export function resolveRows(tab, width) {
  return resolveCatalogRows(tab, width, catalog);
}
