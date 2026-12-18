// Only presentation settings consumed by the piano UI. Never expose the
// managed file, its path, bridge supervisor or power and recovery settings.
const displayFields = [
  'label', 'device', 'keyboard', 'midi', 'bluetooth', 'display', 'notation', 'effects',
  'voicePatches', 'autoStudio', 'autoRecord', 'studio', 'producer', 'shortlist',
  'videos', 'music', 'playalong', 'singalong', 'karaoke', 'lessons', 'sheetmusic',
  'games', 'gameGate', 'gameLimit', 'gameAccess', 'courseAccess', 'gameAddressing',
  'boardGameFullscreen', 'inactivityMinutes', 'whoIsPlayingMinutes', 'screensaver',
  'curfew', 'timing',
];
function displaySettings(config) {
  return Object.fromEntries(displayFields.filter(key => Object.hasOwn(config, key)).map(key => [key, config[key]]));
}

export class PianoConfigProjection {
  constructor({ configService }) { this.configService = configService; }
  display(householdId) {
    const config = this.configService.getHouseholdAppConfig(householdId, 'piano') || {};
    const parsed = displaySettings(config);
    if (config.office?.timing) parsed.office = { timing: config.office.timing };
    if (config.pianos) parsed.pianos = Object.fromEntries(Object.entries(config.pianos)
      .map(([id, piano]) => [id, displaySettings(piano ?? {})]));
    return { parsed, householdTimezone: this.configService.getHouseholdTimezone(householdId) };
  }
  stationCourseCollection(householdId, screenId, key) {
    const shared = this.configService.getHouseholdAppConfig(householdId, 'piano');
    if (!shared) return null;
    const entries = Object.entries(shared.pianos ?? {});
    const matches = (entries.length ? entries : [['default', shared]]).filter(([id, piano]) =>
      (piano?.screensaver?.deviceId ?? shared.screensaver?.deviceId ?? id) === screenId);
    if (matches.length !== 1) return null;
    const videos = { ...shared.videos, ...matches[0][1].videos };
    const keys = value => [value].flat().filter(v => typeof v === 'number' || typeof v === 'string')
      .map(v => String(v).replace(/^plex:/, ''));
    const groups = Array.isArray(videos.collections) && videos.collections.length
      ? videos.collections : [{ plex: videos.plexCollection }];
    const collections = groups.filter(group => keys(group?.plex ?? group?.collections).includes(key));
    const directShows = groups.flatMap(group => keys(group?.shows));
    if (!collections.length && !directShows.includes(key)) return null;
    return id => {
      const tileKey = id.replace(/^plex:/, '');
      return (directShows.includes(tileKey) && (collections.length > 0 || tileKey === key))
        || collections.some(group => !keys(group.exclude_shows).includes(tileKey));
    };
  }
  raw() { return this.configService.getHouseholdAppConfig(null, 'piano') || {}; }
  roster() { return (this.configService.getHouseholdUsers?.() || []).map(String); }
  profile(userId) { return this.configService.getUserProfile(String(userId)) || null; }
  isKnownUser(userId) { return !!this.profile(userId); }
  timezone() { return this.configService.getTimezone?.() ?? null; }
}
