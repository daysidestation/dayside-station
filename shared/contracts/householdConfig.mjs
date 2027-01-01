/**
 * The single source of truth for where a household app's config lives.
 *
 * Folder = the DOMAIN, named after `__backend/src/3_applications/`.
 * Filename = the facet: `config` for domain policy, another name for a
 * surface or a second facet of the same domain.
 *
 * Registration locates a file. Admin access requires an independent decision
 * for its exact path in HOUSEHOLD_APP_CONFIG_ADMIN_ACCESS below.
 *
 * Paths are relative to the household folder, WITHOUT extension — callers
 * resolve .yml/.yaml via `resolveYamlPath`.
 *
 * The loader can still read legacy apps/ files unless the owner opts out.
 * New paths need a setup example or an explicit decision below explaining
 * what happens without one. This decision never validates or writes YAML.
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

// Explicit path approval prevents a registration or rename from granting access.
// Use none, read or write. A missing or unknown decision always denies access.
export const HOUSEHOLD_APP_CONFIG_ADMIN_ACCESS = Object.freeze({
  'agendas/config': 'write',
  'agents/concierge': 'write',
  'agents/config': 'write',
  'ambient/config': 'write',
  'art/artmode': 'write',
  'art/config': 'write',
  'audio/mix': 'write',
  'automotive/vehicles': 'write',
  'camera/archive': 'write',
  'coaching/config': 'write',
  'demo-station/config': 'write',
  'device-trust/config': 'write',
  'donow/config': 'write',
  'economy/config': 'write',
  'entropy/config': 'write',
  'feedback/config': 'write',
  'finance/config': 'write',
  'fitness/config': 'write',
  'gaming/arcade-overlay': 'write',
  'gaming/chess': 'write',
  'gaming/games': 'write',
  'gaming/party-games/config': 'write',
  'gratitude/config': 'write',
  'hardware/barcode/config': 'write',
  'hardware/barcode/relay': 'write',
  // Enabling scan and card ingestion is an installation decision, outside the generic editor.
  'hardware/omr/readers': 'none',
  'hardware/pressure-mats/config': 'write',
  'hardware/scales': 'write',
  'hardware/virtual-devices': 'write',
  'harvest/config': 'write',
  'home-assistant-bridge/config': 'write',
  'lifelog/config': 'write',
  'livestream/config': 'write',
  'media/app': 'write',
  'media/config': 'write',
  'media/intake': 'write',
  'media/provenance': 'write',
  'media/text-editions': 'write',
  'newsreporter/config': 'write',
  'notifications/config': 'write',
  'piano/config': 'write',
  'playback-hub/config': 'write',
  'player/config': 'write',
  'school/school': 'write',
  'share/config': 'write',
  'sheets/config': 'write',
  'shutdown/config': 'write',
  'speech/config': 'write',
  'state-gates/approvals': 'write',
  'state-gates/config': 'write',
  'state-gates/supervisor-presence': 'write',
  'supervision/config': 'write',
  'triage/config': 'write',
  'weekly-review/config': 'write',
  'work/config': 'write',
});

// Each path below intentionally has no initial setup template. The cited
// reader or editor explains the default or the choice the household makes
// later. Add a template and remove its decision together. These entries
// neither grant access nor declare any field-level validation.
export const HOUSEHOLD_APP_CONFIG_NO_TEMPLATE = Object.freeze({
  'audio/mix': {
    reason: 'Device settings overlay the built-in mix defaults. Only households changing those defaults need this file.',
    evidence: '__capabilities/audio-mix/server/adapters/HouseholdMixSettings.mjs',
  },
  'camera/archive': {
    reason: 'Archive and ledger plans require local cameras and storage. The gateway returns no plan until configured.',
    evidence: '__app_modules/household/camera/server/composition/ConfiguredCameraJobRuntimeGateway.mjs',
  },
  'demo-station/config': {
    reason: 'Admin offers a link only to households with a separate demo station. Setup has no address to supply.',
    evidence: 'frontend/src/modules/Admin/Director/useDemoStation.js',
  },
  'donow/config': {
    reason: 'DoNow uses its own screen and presence defaults. Device-specific overrides depend on the installed screens.',
    evidence: '__app_modules/household/donow/server/composition/donow.mjs',
  },
  'economy/config': {
    reason: 'The ledger defaults to per-user storage. A switch to journal storage is a separate household choice.',
    evidence: '__app_modules/money/economy/server/composition/economyApi.mjs',
  },
  'finance/config': {
    reason: 'The Finance form collects account and payroll identifiers after the household selects providers.',
    evidence: '__app_modules/money/finance/browser/admin/FinanceConfig.jsx',
  },
  'gaming/games': {
    reason: 'RetroArch launch overrides require a selected device and its control adapter. No override target is assumed.',
    evidence: '__backend/src/app.mjs',
  },
  'gratitude/config': {
    reason: 'The Gratitude form starts with an empty category list. The household chooses categories and display settings there.',
    evidence: '__app_modules/personal/gratitude/browser/admin/GratitudeConfig.jsx',
  },
  'hardware/barcode/config': {
    reason: 'Scanner mappings depend on registered household devices. The reader starts with an empty settings map.',
    evidence: '__backend/src/app.mjs',
  },
  'hardware/virtual-devices': {
    reason: 'Scripts drive virtual hardware in a demo household. The simulator accepts an empty script by default.',
    evidence: '__backend/src/5_composition/virtualHardware.mjs',
  },
  'home-assistant-bridge/config': {
    reason: 'The household chooses which gates and triggers to expose. The bridge starts with an empty exposure list.',
    evidence: '__capabilities/home-assistant-bridge/server/adapters/HouseholdExposureStore.mjs',
  },
  'lifelog/config': {
    reason: 'The knowledge extractor uses the gateway model unless the household explicitly overrides it.',
    evidence: '__app_modules/personal/lifelog/cli/knowledge.cli.mjs',
  },
  'livestream/config': {
    reason: 'Channel definitions depend on household sources. The live stream reader defaults to an empty list.',
    evidence: '__app_modules/media/livestream/server/composition.mjs',
  },
  'media/text-editions': {
    reason: 'The content registry accepts no household edition preference until the owner selects editions.',
    evidence: '__backend/src/5_composition/contentRegistry.mjs',
  },
  'newsreporter/config': {
    reason: 'The reporter lookup starts with an empty map. Each reporter needs its own household definition.',
    evidence: '__app_modules/media/newsreporter/server/adapters/NewsReporterConfigProjection.mjs',
  },
  'playback-hub/config': {
    reason: 'The hub may switch only configured devices. Without a device list its switch inventory is empty.',
    evidence: '__backend/src/5_composition/access/workloads.mjs',
  },
  'share/config': {
    reason: 'Sharing defaults to the phone. Additional targets depend on the screens installed in this household.',
    evidence: '__app_modules/household/share/server/composition/share.mjs',
  },
  'shutdown/config': {
    reason: 'Shutdown targets depend on installed screens and devices. The default target lists are empty and an active lockdown is stored separately.',
    evidence: '__backend/src/app.mjs',
  },
  'state-gates/approvals': {
    reason: 'Request types require an explicit choice of approvers. Without the file the approval service has no configured types.',
    evidence: '__backend/src/app.mjs',
  },
  'state-gates/config': {
    reason: 'The engine already loads its installed policy. Creating an override during setup would replace that policy.',
    evidence: '__capabilities/state-gates/server/composition.mjs',
  },
  'state-gates/supervisor-presence': {
    reason: 'A household chooses its own supervisors and trackers. Without a list the presence requirement stays off.',
    evidence: '__backend/src/app.mjs',
  },
  'supervision/config': {
    reason: 'A fresh installation waits for enrollment. Existing supervision can retain its stored configuration and device state.',
    evidence: '__backend/src/5_composition/modules/supervision.mjs',
  },
  'work/config': {
    reason: 'Work activity is opt-in. The activity reader stays off unless the household explicitly enables it.',
    evidence: '__backend/src/app.mjs',
  },
});

/** Grouped path for an app, or null when the app is not registered. */
export function appConfigRelPath(appName) {
  return Object.hasOwn(HOUSEHOLD_APP_CONFIGS, appName) ? HOUSEHOLD_APP_CONFIGS[appName] : null;
}

/** Every registered app name. */
export function allAppNames() {
  return Object.keys(HOUSEHOLD_APP_CONFIGS);
}

/** Whether App setup can point to Config for a hand-edited template file. */
export function canEditSetupFile(relativePath) {
  const match = typeof relativePath === 'string' && /^household\/(.+)\.ya?ml$/.exec(relativePath);
  return !!match && HOUSEHOLD_APP_CONFIG_ADMIN_ACCESS[match[1]] === 'write';
}
