// tools/scripts/vendor-names.mjs
// Names of outside products and services. A file under domain/, application/
// or api/ that contains one of them counts once toward the
// `inner-layers-vendor-neutral` rule in audit-layer-imports.mjs.
//
// Matching is whole word and case-insensitive. Comments do not count: they do
// not run, and counting them hid new vendor code behind a reworded comment.
//
// Words that are also ordinary English or ordinary code (exist, canvas,
// harvest, shield, notion, slack, apple, zoom, memos) are left out on purpose.
// A rule that cries wolf gets switched off.
export const VENDOR_NAMES = Object.freeze([
  // notes, tasks, documents
  'joplin', 'obsidian', 'evernote', 'todoist', 'clickup', 'trello', 'notetrace',
  // health, fitness, nutrition
  'strava', 'garmin', 'fitbit', 'withings', 'oura', 'whoop', 'fitnesssyncer',
  'myfitnesspal', 'nutritionix', 'openfoodfacts', 'edamam', 'noom', 'cronometer',
  'sparkyfitness', 'nutritrace', 'mealie', 'grocy',
  // media and reading
  'plex', 'jellyfin', 'emby', 'immich', 'photoprism', 'youtube', 'spotify',
  'audible', 'libby', 'overdrive', 'komga', 'kavita', 'audiobookshelf',
  'vidangel', 'lastfm', 'letterboxd', 'goodreads', 'readwise', 'freshrss',
  'miniflux', 'reddit',
  // messaging and mail
  'telegram', 'discord', 'twilio', 'mailgun', 'gmail',
  // home and devices
  'home assistant', 'homeassistant', 'zigbee2mqtt', 'esphome', 'node-red',
  'frigate', 'reolink', 'fkb', 'jamcorder', 'retroarch', 'emporia',
  'owntracks', 'geopulse',
  // models and speech
  'openai', 'anthropic', 'gpt', 'ollama', 'elevenlabs', 'deepgram',
  // money
  'ynab', 'buxfer', 'plaid',
  // platforms
  'google', 'amazon', 'github', 'dropbox', 'cloudflare', 'infisical',
  'foursquare', 'lichess', 'stockfish', 'glossika', 'beeloo',
]);

// Names that are part of our own vocabulary in one place. Each entry excuses
// one word under one path prefix and must say why. Keep it short: an entry
// here is a decision that the name is ours, not a way to pass the check.
export const VENDOR_ALLOWLIST = Object.freeze([
  { word: 'telegram', under: 'health/server/domain/nutrition/services/auditorPolicy.mjs',
    reason: 'A key of the stored auditor settings and of the settings API. Renaming it means migrating each household.' },
  { word: 'gpt', under: 'health/server/domain/nutrition/services/auditorPolicy.mjs',
    reason: 'The model names a household may choose are stored setting values, validated here.' },
]);

const escape = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s*');

export const VENDOR_NAME_RE = new RegExp(`\\b(${VENDOR_NAMES.map(escape).join('|')})\\b`, 'gi');

const normalize = (hit) => hit.toLowerCase().replace(/\s+/g, ' ');

/** Vendor names in `content` that are not excused for `filePath`, lower case, unique, sorted. */
export function vendorNamesIn(filePath, content) {
  const hits = new Set((content.match(VENDOR_NAME_RE) ?? []).map(normalize));
  for (const { word, under } of VENDOR_ALLOWLIST) {
    if (filePath.includes(under)) hits.delete(word);
  }
  return [...hits].sort();
}
