/**
 * The single source of truth for where a household app's config lives.
 *
 * Folder = the DOMAIN, named after `__backend/src/3_applications/`.
 * Filename = the facet: `config` for domain policy, another name for a
 * surface or a second facet of the same domain.
 *
 * This replaces the directory scan that `configLoader` used to do. A scan
 * cannot express grouping (`hardware/scales.yml` is not `<app>/config.yml`),
 * and — more importantly — it left `AppsConfigService.APP_CONFIGS` and
 * `YamlConfigFileService.ALLOWED_FILES` to be maintained BY HAND. Both drifted:
 * ALLOWED_FILES shipped covering 3 of the 11 files task-13 created, silently
 * 403ing the rest in the admin YAML browser. Both now derive from this map, so
 * adding an app here is the only edit an app needs.
 *
 * SECURITY: this registry is a security boundary. Adding an entry grants the
 * admin YAML browser read/write on that file, because
 * YamlConfigFileService.ALLOWED_FILES derives from it. That is the intended
 * trade — drift-proof beats hand-maintained — but never register a path under
 * an auth directory. (MASKED_DIRS is checked before the allowlist, so a mask
 * would still win, but do not rely on that as the only defence.)
 *
 * Paths are relative to the household folder, WITHOUT extension — callers
 * resolve .yml/.yaml via `resolveYamlPath`.
 *
 * This map is now the ONLY way a household app config is found. The retiring
 * flat `<household>/config/<app>.yml` fallback was deleted in Phase E, after
 * `__backend/tests/unit/system/config/registryCompleteness.test.mjs` proved every
 * registered path resolves on disk and no unregistered colocated config exists.
 * An app missing from this map no longer degrades to a flat file — it simply
 * has no config. Add the entry here; that is the only edit an app needs.
 *
 * WHY THIS LIVES IN shared/contracts/ RATHER THAN 0_system/config/:
 * it is a naming CONTRACT, not config internals. It declares where files live;
 * it holds no logic and does no I/O. Three layers need it — the config loader
 * (`0_system`), the admin apps service (`3_applications`), and later the admin
 * frontend, which already reaches into shared/ by relative path and today keeps
 * its OWN duplicate copy of these paths. `3_applications/` is forbidden from
 * importing `#system/config/*` (layer rule `apps-no-config-internals`), which is
 * what put this file here; `shared/contracts/media/` is the same pattern.
 */
// New opt-in owners do not inherit accidental legacy app configuration.
export const COLOCATED_ONLY_HOUSEHOLD_APPS = Object.freeze(['agenda', 'work', 'triage']);

export const HOUSEHOLD_APP_CONFIGS = Object.freeze({
  agents:           'agents/config',
  agenda:           'agendas/config',
  supervision:      'supervision/config',
  ambient:          'ambient/config',
  art:              'art/config',
  // Household audio mix: curve, step grid and channel default levels
  // (__capabilities/audio-mix). Optional; code defaults govern without it.
  'audio-mix':      'audio/mix',
  artmode:          'art/artmode',
  barcode:          'hardware/barcode/config',
  'barcode-relay':  'hardware/barcode/relay',
  'camera-archive': 'camera/archive',
  chess:            'gaming/chess',
  // Health-coach Telegram cadence + logging-completeness threshold.
  coaching:         'coaching/config',
  // Device trust: the app packages and signing-certificate digests whose
  // Keystore keys may enroll (allowed_packages, allowed_signers). The keys
  // themselves are runtime state beside it (device-trust/keys.yml).
  'device-trust':   'device-trust/config',
  concierge:        'agents/concierge',
  // Where this household's demo station is, `{ url }`, so that Admin can link to it. Optional.
  'demo-station':   'demo-station/config',
  donow:            'donow/config',
  // Payout mode, week close, passes, digest, and the legacy keyed earn/spend
  // maps. The earn RULES are a separate file beside it (economy/earn-rules).
  economy:          'economy/config',
  entropy:          'entropy/config',
  // Feedback recorder review policy (`review:` cooldowns, confidence). The
  // items themselves live beside it in feedback/{app}/{YYYY-MM}/.
  feedback:         'feedback/config',
  finance:          'finance/config',
  fitness:          'fitness/config',
  games:            'gaming/games',
  'arcade-overlay': 'gaming/arcade-overlay',
  'party-games':     'gaming/party-games/config',
  gratitude:        'gratitude/config',
  harvest:          'harvest/config',
  livestream:       'livestream/config',
  lifelog:          'lifelog/config',
  work:             'work/config',
  triage:           'triage/config',
  // `media` is the DOMAIN (plex host, protocol, infinity board ids) and
  // `media-app` is the LibraryApp SURFACE (browse menu, searchScopes). The files
  // on disk were named the other way round before this migration.
  media:            'media/config',
  'media-app':      'media/app',
  // The household's edition of each canon text, per volume ({scripture: {ot: esv}}), set in /admin.
  'text-editions':  'media/text-editions',
  // Audio intake auto-routing: each phone's default screen (`sources:`).
  intake:           'media/intake',
  // Provenance bumper: streaming-service tiers and lookup policy.
  provenance:       'media/provenance',
  newsreporter:     'newsreporter/config',
  notifications:    'notifications/config',
  'omr-readers':    'hardware/omr/readers',
  piano:            'piano/config',
  // Player runtime policy (GET /api/v1/config/player): on_deck, and the
  // adaptive_quality step-down with its risk_memory, read at boot.
  player:           'player/config',
  'playback-hub':   'playback-hub/config',
  'pressure-mats':  'hardware/pressure-mats/config',
  // Home Assistant bridge exposure: which gates and triggers HA sees.
  'home-assistant-bridge': 'home-assistant-bridge/config',
  'state-gates':    'state-gates/config',
  // Parent approval types (__docs/reference/state-gates/approvals.md).
  'state-gates-approvals': 'state-gates/approvals',
  // The household's supervisors and the presence source read for each
  // (`supervisors: [{id, tracker}]`). The location capability publishes
  // "a supervisor is home" to State Gates from it. Optional: absent, nothing
  // is published.
  'supervisor-presence': 'state-gates/supervisor-presence',
  scales:           'hardware/scales',
  // The demo household's virtual devices: scripted sequences, tunes and things to scan.
  'virtual-devices': 'hardware/virtual-devices',
  // Share router (the phone's share sheet): screens a share may play on.
  share:            'share/config',
  // A named policy file reads better than a generic config.yml sitting beside
  // records/ and runtime/.
  school:           'school/school',
  // Shared, durable safety policy for public kiosk shutdown.  Runtime state
  // remains beside it in shutdown/lockdown.yml so a parent can inspect or
  // revoke it by editing/removing that one record.
  shutdown:         'shutdown/config',
  sheets:           'sheets/config',
  // The household voice (__docs/reference/speech/README.md).
  speech:           'speech/config',
  vehicles:         'automotive/vehicles',
  // Immich tags whose assets the weekly review never shows (`hiddenTags`).
  'weekly-review':  'weekly-review/config',
});

/** Grouped path for an app, or null when the app is not registered. */
export function appConfigRelPath(appName) {
  return HOUSEHOLD_APP_CONFIGS[appName] ?? null;
}

/** Every registered app name. */
export function allAppNames() {
  return Object.keys(HOUSEHOLD_APP_CONFIGS);
}
