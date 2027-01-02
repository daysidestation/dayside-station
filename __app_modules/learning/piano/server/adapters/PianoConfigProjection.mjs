// Only presentation settings consumed by the piano UI. Never expose the
// managed file, its path, bridge supervisor or power and recovery settings.
const displayFields = [
  'label', 'device', 'keyboard', 'midi', 'bluetooth', 'display', 'notation', 'effects',
  'voicePatches', 'autoStudio', 'autoRecord', 'studio', 'producer', 'shortlist',
  'videos', 'music', 'playalong', 'singalong', 'karaoke', 'lessons', 'sheetmusic',
  'games', 'gameGate', 'gameLimit', 'gameAccess', 'courseAccess', 'gameAddressing',
  'boardGameFullscreen', 'inactivityMinutes', 'whoIsPlayingMinutes', 'screensaver',
  'curfew', 'timing', 'mashing', 'refreshWhenIdle', 'together',
];
function displaySettings(config) {
  return Object.fromEntries(displayFields.filter(key => Object.hasOwn(config, key)).map(key => [key, config[key]]));
}

export class PianoConfigProjection {
  constructor({ configService, logger = null }) { this.configService = configService; this.logger = logger; }
  /**
   * The kiosk's settings, re-read from the file on every request: an edit to
   * piano/config.yml (a learner's `perform: guided`, say) reaches the tablet on
   * its next load instead of waiting for a container restart. The re-read also
   * refreshes the served snapshot, so raw() sees the same edit. A file that does
   * not parse keeps the last good config served.
   */
  display(householdId) {
    this.#reload(householdId);
    const config = this.configService.getHouseholdAppConfig(householdId, 'piano') || {};
    const parsed = displaySettings(config);
    if (config.office?.timing) parsed.office = { timing: config.office.timing };
    if (config.pianos) parsed.pianos = Object.fromEntries(Object.entries(config.pianos)
      .map(([id, piano]) => [id, displaySettings(piano ?? {})]));
    const visualizer = this.#visualizer(householdId);
    return { parsed, ...(visualizer && { visualizer }), householdTimezone: this.configService.getHouseholdTimezone(householdId) };
  }
  /**
   * The shared-room piano page's own block from the device file. The page gets it
   * here because the whole device list names hosts and accounts, which a shared
   * screen may not read.
   */
  #visualizer(householdId) {
    const block = this.configService.getDeviceConfig?.('office-tv', householdId ?? null)?.modules?.['piano-visualizer'];
    if (!block) return null;
    return Object.fromEntries(['keyboard', 'on_open', 'on_close'].filter(key => Object.hasOwn(block, key)).map(key => [key, block[key]]));
  }
  #reload(householdId) {
    if (typeof this.configService.reloadHouseholdAppConfig !== 'function') return;
    try { this.configService.reloadHouseholdAppConfig(householdId ?? null, 'piano'); }
    catch (error) { this.logger?.warn?.('piano.config.reload-failed', { error: error?.message }); }
  }
  /** The settings as they are in the file now. */
  current() { this.#reload(null); return this.raw(); }
  raw() { return this.configService.getHouseholdAppConfig(null, 'piano') || {}; }
  roster() { return (this.configService.getHouseholdUsers?.() || []).map(String); }
  profile(userId) { return this.configService.getUserProfile(String(userId)) || null; }
  isKnownUser(userId) { return !!this.profile(userId); }
  timezone() { return this.configService.getTimezone?.() ?? null; }
}
