/**
 * The page manifest: one shape for every paged source (Starter Library books, Komga
 * books), read by the browser's paged reader.
 *
 * {
 *   title: 'August 2010',
 *   totalPages: 128,
 *   readingDirection: 'ltr',          // optional; 'ltr' | 'rtl'; absent means 'ltr'
 *   pages: [{
 *     index: 1,                       // 1..totalPages, in order
 *     url: '/api/v1/…',               // same-origin path under /api/v1/
 *     width: 3200, height: 4810,      // optional; pixels of the source page
 *     label: 'Page 1',
 *     description: 'Scanned page 1 of 128',
 *     transcript: '…',                // optional
 *   }],
 *   credits: [],                      // optional here; the Starter Library requires its own
 * }
 */

export const PAGE_URL_PREFIX = '/api/v1/';
export const READING_DIRECTIONS = Object.freeze(['ltr', 'rtl']);

const hasText = value => typeof value === 'string' && value.trim().length > 0;
const isPositive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;

/** A same-origin API path: no scheme, no host, no way out of /api/v1/. */
export function isPageUrl(url) {
  if (typeof url !== 'string' || !url.startsWith(PAGE_URL_PREFIX) || url.length === PAGE_URL_PREFIX.length) return false;
  if (url.includes('\\') || /[\u0000-\u0020]/.test(url)) return false;
  const path = url.split(/[?#]/)[0];
  return !path.split('/').some(segment => segment === '..' || segment === '.');
}

/**
 * @param {unknown} manifest
 * @returns {{ valid: boolean, errors: string[] }} every problem found; never throws
 */
export function validatePageManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { valid: false, errors: ['manifest must be an object'] };
  }
  const { title, totalPages, readingDirection, pages, credits } = manifest;

  if (!hasText(title)) errors.push('title must be a non-empty string');
  const countValid = Number.isSafeInteger(totalPages) && totalPages > 0;
  if (!countValid) errors.push('totalPages must be a positive integer');
  if (readingDirection !== undefined && !READING_DIRECTIONS.includes(readingDirection)) {
    errors.push("readingDirection must be 'ltr' or 'rtl'");
  }
  if (credits !== undefined && !Array.isArray(credits)) errors.push('credits must be a list');

  if (!Array.isArray(pages)) {
    errors.push('pages must be a list');
    return { valid: false, errors };
  }
  if (countValid && pages.length !== totalPages) {
    errors.push(`pages has ${pages.length} entries but totalPages is ${totalPages}`);
  }
  pages.forEach((page, offset) => {
    const at = `pages[${offset}]`;
    if (!page || typeof page !== 'object') {
      errors.push(`${at} must be an object`);
      return;
    }
    if (page.index !== offset + 1) errors.push(`${at}.index must be ${offset + 1}`);
    if (!isPageUrl(page.url)) errors.push(`${at}.url must be a path under ${PAGE_URL_PREFIX}`);
    for (const side of ['width', 'height']) {
      if (page[side] != null && !isPositive(page[side])) errors.push(`${at}.${side} must be a positive number when present`);
    }
    if (!hasText(page.label)) errors.push(`${at}.label must be a non-empty string`);
    if (!hasText(page.description)) errors.push(`${at}.description must be a non-empty string`);
    if (page.transcript != null && typeof page.transcript !== 'string') errors.push(`${at}.transcript must be a string when present`);
  });

  return { valid: errors.length === 0, errors };
}

export default validatePageManifest;
