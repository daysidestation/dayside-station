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
  raw() { return this.configService.getHouseholdAppConfig(null, 'piano') || {}; }
  roster() { return (this.configService.getHouseholdUsers?.() || []).map(String); }
  profile(userId) { return this.configService.getUserProfile(String(userId)) || null; }
  isKnownUser(userId) { return !!this.profile(userId); }
  timezone() { return this.configService.getTimezone?.() ?? null; }
}
