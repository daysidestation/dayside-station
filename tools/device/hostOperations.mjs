// Reviewed consumers in the indexed host tree. Each operation key binds kind, line and
// static specifier when present. Recheck provenance, sinks and targets before updating.
// npm automatically invokes lifecycle hooks, including for nested runs.
const development = {
  scripts: {
    'package.json': {
      dev: 'npm run start:dev',
      'prestart:dev': 'node tools/scripts/setup-owner-dependencies.mjs && node tools/scripts/setup-owner-dependencies.mjs --check',
      'start:dev': 'concurrently "npm run backend:dev" "npm run frontend:dev"',
      'backend:dev': 'nodemon --config tools/scripts/config/nodemon.json --watch __backend --watch __app_modules --watch __capabilities --ext js,mjs,json,yml __backend/index.js',
      'frontend:dev': 'npm run dev --prefix frontend',
    },
    'frontend/package.json': { predev: 'node scripts/prepare-public-assets.mjs', dev: 'vite' },
  },
  targets: ['tools/scripts/setup-owner-dependencies.mjs', '__backend/index.js', 'frontend/scripts/prepare-public-assets.mjs'],
  callers: {
    'tools/scripts/config/nodemon.json': '8c2fc093ff1a1a1f9811a8ba00c6b30e2dfbeddacf5bd8bb0b0ec50730afc6ec',
  },
}

export const operations = new Map([
  ['tools/device/hostEvidence.mjs', {
    purpose: 'Compare the canonical installed package file with its reviewed SHA-256 digest',
    reads: ['1e2ed0b689e1739797bceed43447c537144e1177e4a402d5e9aa162dc6f98ebb'],
  }],
  ['__app_modules/games/emulator/server/adapters/FilesystemEmulatorAssetRepository.mjs', {
    purpose: 'ROM stream chunks into the asset checksum',
    reads: [
      '7d630377467903e4671c720ede9bdf7c854e9093889467ae445becc40708c3ad',
    ],
  }],
  ['__app_modules/games/emulator/server/adapters/emulatorFileSupport.mjs', {
    purpose: 'Full or ranged emulator asset response stream',
    reads: [
      '7dbae293e8d7c376695586ce6c51e697848f3a46f7e6a2162567c993fd88e46d',
      '3e53758f1b29e7a8ca988f7fbd44315c0b70b516d182bf5e41d5fed775fee940',
    ],
  }],
  ['__app_modules/games/party-games/cli/charades-history.cli.test.mjs', {
    purpose: 'Compare timestamped charades backups across retries and modify challenge ordering in the saved charades YAML fixture',
    reads: [
      '3f065c5c8a6218986d500e309c3564ddf176830719c598adeb635181812ede6f',
      'f1a88ba33a1b6a80b1db6a621d6e7abc3e120bb106b98a6851861c7d1b499f9e',
      '2ad5277c1fd37a586104e6aafa019963f2c57ce9b781b1fab5147c78dd49dc7a',
      '7702639ea2e1a6dda8c63ef18ce80837d772bea73b7dd2681f695800654d2334',
    ],
  }],
  ['__app_modules/household/agenda/id.guard.test.mjs', {
    purpose: 'Source text matched against architecture rules without evaluation',
    reads: [
      '1be796479f4b68f9bf114bba77fc5a74406ec9174985f3ad9504e41c8a30d477',
      '9d7103af0d5d8f7bd6b92668977486c3316c369ccb13fe6c6b50aa7a3a8d289f',
    ],
  }],
  ['__app_modules/household/agenda/publicSurface.guard.test.mjs', {
    purpose: 'Source text matched against architecture rules without evaluation',
    reads: [
      'dfd3ed9044de35d420323c78f4770c7b5b6b055a760be66ebb3915edf19de2f1',
      'dd86f734dca2566961cb1aad3c38fda2a3865edb978bed53502ff397116e9669',
    ],
  }],
  ['__backend/tests/unit/architecture/applicationP0A4P0BCompositionBoundaries.test.mjs', {
    purpose: 'Source text matched against architecture rules without evaluation',
    reads: [
      'eb52f44817fb264d51dd9d81105d828cfe85d27c36e6a25bbc70ce3337338569',
    ],
  }],
  ['__backend/tests/unit/architecture/applicationP0ACompositionBoundaries.test.mjs', {
    purpose: 'Source text matched against architecture rules without evaluation',
    reads: [
      'ded83ae7cd3747dde5610c7311a38909a47b966c183b11c730a9384d6ed12da2',
      'ee0b2ebf26dbc5f3b89da8771d03b53775affcdb6dda1f13103b3cef020b9071',
    ],
  }],
  ['__app_modules/household/supervision/server/application/EnforcementIncidentReporter.test.mjs', {
    purpose: 'Compare persisted supervision incidents before and after retry',
    reads: [
      'df63371c3f97194e8f5a21a5c8eb62667d9c626656cf198a4462ccd2c9396c76',
      'ed18aca8e431c9f8465a61f3d88a2e27704a9e66abb536a3f4d61d5a769ca650',
    ],
  }],
  ['__app_modules/learning/piano/browser/PianoKiosk/desk/PianoHomeDesk.layout.test.jsx', {
    digest: '7a7748021adc25ffa80e2769dae5d82268b4c904e93fa0565f31f977de4145b0',
    type: 'host-source', purpose: 'esbuild loads the piano icon module with raw SVG and styles',
    sites: ['read:86', 'read:87', 'read:97'],
    targets: [
      '__app_modules/learning/piano/browser/ui/icons/Icon.jsx',
    ],
  }],
  ['__app_modules/learning/piano/browser/PianoKiosk/modes/Exercises/ExerciseRun.measure.test.jsx', {
    digest: '368cd3d340c560ec32922cdd0eded31ea7870fb61337fc2bf751dc4cdbbe1fff',
    type: 'host-source', purpose: 'esbuild loads the piano icon module with raw SVG and styles',
    sites: ['read:517', 'read:520', 'read:574'],
    targets: [
      '__app_modules/learning/piano/browser/ui/icons/Icon.jsx',
    ],
  }],
  ['__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/LearnCoach.journey.test.jsx', {
    digest: 'c6292dbb27b44626f93c6ee33d6d4aeeee932da4422a18d30ccdaccb610772c0',
    type: 'host-source', purpose: 'esbuild loads the piano icon module with raw SVG and styles',
    sites: ['read:45', 'read:48'],
    targets: [
      '__app_modules/learning/piano/browser/ui/icons/Icon.jsx',
    ],
  }],
  ['__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/LearnDrillScreen.journey.test.jsx', {
    digest: 'b8bf459cdb2c903b97ea2236d81e9399f558b85690be567f9b7fa646c92cc123',
    type: 'host-source', purpose: 'esbuild loads the piano icon module with raw SVG and styles and the engraving failure probe',
    sites: ['read:50', 'read:61', 'read:64'],
    targets: [
      '__app_modules/learning/piano/browser/ui/icons/Icon.jsx',
      '__capabilities/music-notation/browser/renderers/osmdRender.js',
    ],
  }],
  ['__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/LearnDrillScreen.layout.journey.test.jsx', {
    digest: 'f5152493a5ee5b2165e75b154cd24a2f98f55506194fe34d04ba2f2b59756d03',
    type: 'host-source', purpose: 'esbuild loads the piano icon module with raw SVG and styles',
    sites: ['read:42', 'read:45'],
    targets: [
      '__app_modules/learning/piano/browser/ui/icons/Icon.jsx',
    ],
  }],
  ['__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/LearnLeadInHeader.journey.test.jsx', {
    digest: '04c3bf75cffb6ed6a17ce882101616a5255fd4a0be86ea859a822718effe1b6a',
    type: 'host-source', purpose: 'esbuild loads the piano icon module with raw SVG and styles',
    sites: ['read:44', 'read:47'],
    targets: [
      '__app_modules/learning/piano/browser/ui/icons/Icon.jsx',
    ],
  }],
  ['__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/LearnTies.journey.test.jsx', {
    digest: '6e39e23e3d36b004f7c4ae19b5ef6ecdbe229f0faace225078dcc9dcc513b249',
    type: 'host-source', purpose: 'esbuild loads the piano icon module with raw SVG and styles',
    sites: ['read:60', 'read:63'],
    targets: [
      '__app_modules/learning/piano/browser/ui/icons/Icon.jsx',
    ],
  }],
  ['__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/LearnerAssist.journey.test.jsx', {
    digest: 'a2fe4b19d6945f35db2c5b6c07606a7a5aae3fbeb65167eb53eeeb11a42356ae',
    type: 'host-source', purpose: 'esbuild loads the piano icon module with raw SVG and styles',
    sites: ['read:40', 'read:43'],
    targets: [
      '__app_modules/learning/piano/browser/ui/icons/Icon.jsx',
    ],
  }],
  ['__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/ScoreOverlays.journey.test.jsx', {
    digest: '55c84aa58ed43cb68fe10621ab50268ffa34275023af8688b38b3593548cdc17',
    type: 'host-source', purpose: 'esbuild loads the piano icon module with raw SVG and styles',
    sites: ['read:50', 'read:53'],
    targets: [
      '__app_modules/learning/piano/browser/ui/icons/Icon.jsx',
    ],
  }],
  ['__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/TroubleSpots.journey.test.jsx', {
    digest: '2c187d047dcc66b4f67d60f557041ae1baf7d468d960145579ac22807458b650',
    type: 'host-source', purpose: 'esbuild loads the piano icon module with raw SVG and styles',
    sites: ['read:40', 'read:43'],
    targets: [
      '__app_modules/learning/piano/browser/ui/icons/Icon.jsx',
    ],
  }],
  ['__app_modules/learning/piano/browser/PianoKiosk/modes/SheetMusic/WrongNoteHint.journey.test.jsx', {
    digest: 'e324320e037b1f8f52e3daef26ece6859abe1183fd642be2a52d171213a1e384',
    type: 'host-source', purpose: 'esbuild loads the piano icon module with raw SVG and styles',
    sites: ['read:47', 'read:50'],
    targets: [
      '__app_modules/learning/piano/browser/ui/icons/Icon.jsx',
    ],
  }],
  ['__app_modules/learning/piano/browser/PianoKiosk/modes/Singalong/loadStretchEngine.js', {
    digest: 'c9f9a078becc77031d9b9c7f8f3892dccda97f48c7ed87eb2ce9373936bd29cc',
    type: 'npm', purpose: 'Frontend package entry',
    sites: ['import:11:../../../../../../../frontend/node_modules/signalsmith-stretch/SignalsmithStretch.mjs?url', 'import:14:../../../../../../../frontend/node_modules/signalsmith-stretch/SignalsmithStretch.mjs?url'],
    targets: [
      'frontend/node_modules/signalsmith-stretch/SignalsmithStretch.mjs',
    ],
  }],
  ['__app_modules/learning/school/browser/Programs/SchoolDebrief/SchoolDebrief.layout.test.jsx', {
    digest: '48c828f9baba2fca5a22412065a87ae3dc9579d5d0cb42243f72e2081ccba2fc',
    type: 'host-source', purpose: 'esbuild loads the school icon registry with raw SVG and styles',
    sites: ['read:83', 'read:84', 'read:95'],
    targets: [
      '__app_modules/learning/school/browser/home/icons/iconRegistry.js',
    ],
  }],
  ['__app_modules/learning/school/cli/docs.test.mjs', {
    purpose: 'Missing card and published directories must reject reads',
    reads: [
      '0e713504e54edb169a8b50a6d22c53a2e89c0ccda40a2b981d02c9ad833941e3',
      '06abdbba0409be64a17e22b4da607ab5083beb3c4f8029a0fe77a399a9fa15d8',
      '540ea09aa44685aa4e919425e1c447662054cf67d02f16ca422ba967f6e213dd',
    ],
  }],
  ['__app_modules/learning/school/cli/school.mjs', {
    digest: '9869e77c2b2ff56ac6ff6977b6cea99cb04c28df8b75fe500ba9c29ef99b400d',
    type: 'host-source', purpose: 'School namespace dispatch table',
    sites: ['import:173'],
    targets: [
      '__app_modules/learning/school/cli/guidedLesson.mjs',
      '__app_modules/learning/school/cli/worksheet.mjs',
      '__app_modules/learning/school/cli/decoys.mjs',
      '__app_modules/learning/school/cli/math-assets.mjs',
      '__app_modules/learning/school/cli/sim.mjs',
      '__app_modules/learning/school/cli/docs.mjs',
      '__app_modules/learning/school/cli/catalog.mjs',
      '__app_modules/learning/school/cli/flashcards.mjs',
      '__app_modules/learning/school/cli/cardLadder.mjs',
      '__app_modules/learning/school/cli/sentenceLadder.mjs',
      '__app_modules/learning/school/cli/certify.mjs',
      '__app_modules/learning/school/cli/calc.mjs',
      '__app_modules/learning/school/cli/learner.mjs',
      '__app_modules/learning/school/cli/booklog.cli.mjs',
      '__app_modules/learning/school/cli/agenda.mjs',
      '__app_modules/learning/school/cli/omr.mjs',
      '__app_modules/learning/school/cli/ops.mjs',
    ],
  }],
  ['__app_modules/learning/school/cli/sim.mjs', {
    purpose: 'Parse lesson and assignment inputs with js-yaml',
    reads: [
      '2d86da5a24a878b43cda3ad0ba80afb0970e9d608126ea4c8079b6d633ea4ea5',
      'f44911023b39a01cd9fd0a7aeca0fdd8cc61914a61aaca0929cf42c3383bc4bb',
    ],
  }],
  ['__app_modules/learning/school/server/adapters/persistence/YamlPrintedActivityStore.test.mjs', {
    purpose: 'Compare the quarantined activity record to corrupt bytes',
    reads: [
      '6f2e05474df27ae5b1392e594df45260fb7a66e379a77225ab7e849d3b8a6ba1',
    ],
  }],
  ['__app_modules/learning/school/server/rendering/documents/vendorFonts.test.mjs', {
    digest: 'acf6632dbeb5dde5fd779971b413e8a72f0483df35cc33455fd577cd2373c100',
    type: 'host-source', purpose: 'Inline Node vendor font environment probe',
    sites: ['process:86'],
    targets: [
      '__app_modules/learning/school/server/rendering/documents/vendorFonts.mjs',
    ],
  }],
  ['__app_modules/media/media-library/browser/surround/modules/ClipBand.measure.test.jsx', {
    purpose: 'Serve predefined surround font buffers in layout fixture',
    reads: [
      '7d370fd2cf17d9ea0955d705cf2c2887d6c7c015261f775eda8126a003a9a7c1',
    ],
  }],
  ['__capabilities/playback/browser/surround/band.measure.test.jsx', {
    purpose: 'Serve predefined surround font buffers in layout fixture',
    reads: [
      'a7f9ef8360621adac997105af5369d68e4ace0d4ee46706643aaf2b305320474',
    ],
  }],
  ['__app_modules/media/media-library/cli/concert-index.cli.mjs', {
    digest: '360ff83e131ee0a93f00a1f2afc4dd96ada383f16aea63081ce0a824dbd29489',
    type: 'tool', purpose: 'ffmpeg clips, ffprobe chapters and configured Python or uv audio classifier',
    sites: ['process:365', 'process:424'],
    targets: [
      '__app_modules/media/media-library/cli/audio-events.py',
    ],
  }],
  ['__app_modules/media/media-library/cli/concert-index.cli.test.mjs', {
    digest: '417cbce1206746be2534753ce6e599d23fbbe4e7cd6e66d7e868d95a044bf669',
    type: 'host-source', purpose: 'Run concert index help and validation through both entrypoints',
    sites: ['process:309'],
    targets: [
      'tools/cli/concert-index.cli.mjs',
      '__app_modules/media/media-library/cli/concert-index.cli.mjs',
    ],
  }],
  ['__app_modules/media/media-library/cli/contentfilter.cli.mjs', {
    digest: 'dd95210dae5f915dde00dc0ebb85fb1ca1a86f2ccb4f01475e4764097abba702',
    type: 'tool', purpose: 'Operator Python or uv runtime with fixed align helper and merge parsed edit list and override documents',
    sites: ['process:615', 'read:917', 'read:941', 'read:943', 'read:1015'],
    targets: [
      '__app_modules/media/media-library/cli/contentfilter/align.py',
    ],
  }],
  ['__app_modules/media/media-library/cli/contentfilter/copySetup.mjs', {
    digest: '903197eeb1fe71d777463f6a63883a1610220bd4728682ab6f75e22281b9dff9',
    type: 'tool', purpose: 'Operator Python or uv runtime with fixed transcribe helper',
    sites: ['process:59'],
    targets: [
      '__app_modules/media/media-library/cli/contentfilter/transcribe.py',
    ],
  }],
  ['__app_modules/media/media-library/cli/contentfilter/pinCommand.mjs', {
    digest: 'b290f94dd979004379d4bf22a769714f1aa11ccbb822adf23990371e773fd8f9',
    type: 'tool', purpose: 'Operator Python or uv runtime with fixed relisten helper',
    sites: ['process:97'],
    targets: [
      '__app_modules/media/media-library/cli/contentfilter/relisten.py',
    ],
  }],
  ['__app_modules/media/media-library/server/adapters/content-filter/PythonWordAligner.mjs', {
    digest: 'd1b8b040ddd52884fa33e71a8f9907ac47d9d8ad6f8cf3f7caeebfbe07bc6822',
    type: 'tool', purpose: 'Operator Python or uv runtime with fixed align_words helper',
    sites: ['process:33'],
    targets: [
      '__app_modules/media/media-library/cli/contentfilter/align_words.py',
    ],
  }],
  ['__app_modules/media/media-library/server/adapters/content-filter/ChildProcessContentFilterCli.mjs', {
    digest: '1ea0a65396bf4cbd8c874ee3255274490afc3c7fbda5da0e52330de295c41513',
    type: 'host-source', purpose: 'Node content filter worker with optional nice prefix',
    sites: ['process:40'],
    targets: [
      '__app_modules/media/media-library/cli/contentfilter.cli.mjs',
    ],
    callers: {
      '__app_modules/media/media-library/cli/contentfilter.cli.mjs': 'dd95210dae5f915dde00dc0ebb85fb1ca1a86f2ccb4f01475e4764097abba702',
      '__app_modules/media/media-library/server/composition/content-filter-jobs.mjs': '94dc9b25ed1dddcd23c7ae74e31408590ff275ae57396686df1019aa2e73ffda',
    },
  }],
  ['__app_modules/media/media-library/server/adapters/content-filter/MagickRefineRenderer.mjs', {
    digest: '5a1082435031b55f00f3269872c64924c9195f4113ff4cc41da86adfec286988',
    type: 'tool', purpose: 'ImageMagick installation version probe',
    sites: ['process:25'],
  }],
  ['__app_modules/media/media-library/server/application/content-filter/usecases/plainNodeImport.test.mjs', {
    digest: '20bfc86c5874f66c57d208a63a81c4e5e697f2cfdfbd6337a13fb4766ba5cbda',
    type: 'host-source', purpose: 'Inline Node imports the five content-filter use cases',
    sites: ['process:15'],
    targets: [
      '__app_modules/media/media-library/server/application/content-filter/usecases/ContentFilterReview.mjs',
      '__app_modules/media/media-library/server/application/content-filter/usecases/ContentFilterLibrary.mjs',
      '__app_modules/media/media-library/server/application/content-filter/usecases/ContentFilterScenes.mjs',
      '__app_modules/media/media-library/server/application/content-filter/usecases/GetContentFilter.mjs',
      '__app_modules/media/media-library/server/application/content-filter/usecases/ContentFilterArt.mjs',
    ],
  }],
  ['__app_modules/wellness/fitness/cli/lib/scan.mjs', {
    digest: 'cc7aa66c2dedc74c8208ada892efc004904353317a8e2fbab784e1b8c2bd0647',
    type: 'host-source', purpose: 'Sliver repair loads the fitness use case and repository',
    sites: ['import:291', 'import:294'],
    targets: [
      '__app_modules/wellness/fitness/server/application/sliverAbsorption.mjs',
      '__app_modules/wellness/fitness/server/adapters/YamlFitnessHistoryRepository.mjs',
    ],
  }],
  ['__app_modules/wellness/fitness/cli/skyline-skin.cli.mjs', {
    digest: '44f0893e90b3041be23141f49f60992e3f6540781d778096cf2f106f460c781a',
    type: 'host-source', purpose: 'Restart the same Node entry with module detection',
    sites: ['process:192'],
    targets: [
      '__app_modules/wellness/fitness/cli/skyline-skin.cli.mjs',
    ],
  }],
  ['__app_modules/wellness/fitness/server/adapters/FitnessSimulationProcess.mjs', {
    digest: '9c7ef601573eb4ebc0819c0e28e6ff21526c98469436a387ee6abe707064cc01',
    type: 'simulation', purpose: 'Fitness API starts its controller simulation through Node',
    sites: ['process:30'],
    targets: [
      '__app_modules/wellness/fitness/services/fitness-controller/simulation.mjs',
    ],
    callers: {
      '__app_modules/wellness/fitness/server/composition/fitnessApi.mjs': '3953f13df8d2dd519bad1af4ce37a325fbd8ea47aff50f9644aa38b4de2295a2',
    },
  }],
  ['tools/config/seed-demo-activity.mjs', {
    digest: 'd74eee48da295573250f742292ca02aff840d51fdc1a14234629dba40edce189',
    type: 'tool', purpose: 'Demo marker in the rendered data directory named on the command line',
    sites: ['read:331'],
  }],
  ['__backend/src/0_system/utils/exclusiveFileLock.test.mjs', {
    digest: '2cb6260bbc304e88a215041dc3f93befa51b1e4f2a6777bfa656e4c8b4e10eac',
    type: 'host-source', purpose: 'Inline Node lock contention child',
    sites: ['process:28'],
    targets: [
      '__backend/src/0_system/utils/exclusiveFileLock.mjs',
    ],
  }],
  ['__backend/src/1_adapters/secrets/InfisicalSecretsProvider.flushExit.test.mjs', {
    digest: 'c5668451c7efa8568f8b7b0bf0dd935b86d3fd10cd3f04e755a52fcc20e2a530',
    type: 'host-source', purpose: 'Temporary child probes secret provider flush on exit',
    sites: ['process:40'],
    targets: [
      '__backend/src/1_adapters/secrets/InfisicalSecretsProvider.mjs',
    ],
  }],
  ['__backend/src/1_adapters/secrets/keySources.mjs', {
    digest: 'a11eb8cdb7d533b2279e23d50bcd7f3d1d4aa050e55055c34c0dc02eed0e19ef',
    type: 'configuration', purpose: 'External vault command argv from operator key source with shell disabled',
    sites: ['process:65'],
  }],
  ['__capabilities/playback/cli/talk-progress-ids.cli.test.mjs', {
    purpose: 'Compare talk ID migration backup with raw YAML',
    reads: [
      'f451f10fcef84286a94fa2e995225a5664b75ab38e88cf8881d6ead3738a3722',
    ],
  }],
  ['frontend/scripts/fetch-webaudiofont-presets.mjs', {
    digest: 'f762b92add76957db2896d15146f672f7faff1da263c11fc860e7748e14cffc5',
    type: 'external-code', purpose: 'WebAudioFont catalog constructor from the installed npm entry',
    packageName: 'webaudiofont',
    integrity: 'sha512-k2NKWcYaQnK4Kr9anSb/I+EL0ZwVLXYywZl0aadvnIH16pwzjodfqwPYnjFU/rvhQROVERfuUHUXfzPEow9oig==',
    entryDigest: 'c3ad347f309b2e18e0b60f09c11f5366319bae9f73b3c7d89c8537a305cc0f47',
    sites: ['read:41:frontend/node_modules/webaudiofont/npm/dist/WebAudioFontPlayer.js'],
    targets: [
      'frontend/node_modules/webaudiofont/npm/dist/WebAudioFontPlayer.js',
    ],
  }],
  ['frontend/scripts/prepare-public-assets.mjs', {
    digest: '373a63aa2352f7d1076caf3ad9da698c793dfe2ea387b3fd69a0aff62c6d16aa',
    type: 'tool', purpose: 'Configured ffmpeg version probe and asset conversion',
    sites: ['process:146', 'process:173'],
  }],
  ['frontend/src/modules/Input/hooks/useNativeAudioBridge.js', {
    digest: '2e2a249c9c35f3b10be6b5e8bc17b5cf0a2d5589113563c8423fde58b36a04af',
    type: 'host-source', purpose: 'Blob module wraps the raw Speex implementation',
    sites: ['import:252'],
    targets: [
      'frontend/src/lib/audio/speex_aec.js',
    ],
  }],
  ['scripts/access/check-api-contracts.mjs', {
    digest: '58a274f523aa0a6889f33a944e79b1feb6d247ef30db49bf366f2653e8b67da2',
    type: 'tool', purpose: 'Vitest runner with repository configuration and test discovery and check parsed API inventory rows and bindings',
    sites: ['process:222:npm', 'read:234'],
    scripts: { 'package.json': { 'test:file': 'vitest run --config tests/_infrastructure/config/vitest.config.mjs' } },
    targets: [
      'tests/_infrastructure/config/vitest.config.mjs',
    ],
  }],
  ['scripts/access/preflight/fixtures.mjs', {
    digest: '7852eb7c1475c03c4f554b8ee39aa526c99dbfaa197933e1051493fef65317b0',
    type: 'tool', purpose: 'Vitest runner with repository configuration and test discovery and index Vitest JSON results by scenario',
    sites: ['process:19:node_modules/vitest/vitest.mjs', 'read:25'],
    targets: [
      'tests/_infrastructure/config/vitest.config.mjs',
    ],
  }],
  ['tests/_infrastructure/harnesses/integrated.harness.mjs', {
    digest: '1efab1f29b5efdc37f280bbe588092c328c5e89900223f0683acc256e9db92a0',
    type: 'tool', purpose: 'Vitest runner with repository configuration and test discovery',
    sites: ['process:62:node_modules/.bin/vitest'],
    targets: [
      'tests/_infrastructure/config/vitest.config.mjs',
    ],
  }],
  ['tests/_infrastructure/harnesses/isolated.harness.mjs', {
    digest: 'faafd154eee8f3940b6b407e7e606ced376e205aa033a5f065e853b899ad63e4',
    type: 'tool', purpose: 'Vitest runner with repository configuration and test discovery',
    sites: ['process:53:frontend/node_modules/.bin/vitest', 'read:90'],
    targets: [
      'tests/_infrastructure/config/vitest.config.mjs',
    ],
  }],
  ['tests/_infrastructure/harnesses/live.harness.mjs', {
    digest: '1958e79bbaa36f21f1afdbf752ab3690cfc6a1d38a2085d834cf882996315e5d',
    type: 'tool', purpose: 'Vitest runner with repository configuration and test discovery',
    sites: ['process:86:npx'],
    targets: [
      'tests/_infrastructure/config/vitest.config.mjs',
    ],
  }],
  ['tests/live/adapter/harness.mjs', {
    digest: 'f05f458fb80316b612291b42827c8aee3cb0129c23e3c88ec617622b3ecce706',
    type: 'tool', purpose: 'Vitest runner with repository configuration and test discovery',
    sites: ['process:178:npx'],
    targets: [
      'tests/_infrastructure/config/vitest.config.mjs',
    ],
  }],
  ['tools/scripts/gate-vitest.mjs', {
    digest: '76b72ac9df33a67292a4a1b7ebd874259adad6583c59121555fabed2bed65677',
    type: 'tool', purpose: 'Vitest runner with repository configuration and test discovery and aggregate Vitest JSON chunk results',
    sites: ['read:170', 'process:279:npx', 'read:292'],
    targets: [
      'tests/_infrastructure/config/vitest.config.mjs',
    ],
  }],
  ['scripts/access/preflight/meal.mjs', {
    purpose: 'Meal provider fixture call counter and decode private meal fixture into request parameters',
    reads: [
      '4086198fa8181f731a085a8619fcb95772942e3fe285130601e4fea16d223d75',
      '2b1beab26eb950b887a18b545b4c15b24b0832ca26759d31e2cdf1e61ed67f08',
    ],
  }],
  ['scripts/access/rehearse-installed.mjs', {
    digest: 'fc999c8033768c1f2ae1a48c7f342a3a783125c1ca89bc58edd5a28211042130',
    type: 'host-source', purpose: 'Rehearsal runs identity CLI and coverage check with publisher preload',
    sites: ['process:25'],
    targets: [
      'tools/cli/identity-access.cli.mjs',
      'scripts/access/check-surface-coverage.mjs',
      'scripts/access/preflight/publisher.mjs',
    ],
  }],
  ['tests/unit/device/impact.test.mjs', {
    digest: '004d9bc94e1a18a0fc390a0456a4a1e7fc9b4f6e3de3b47f1abbbb186286f19e',
    type: 'inspection', purpose: 'Create a plain tar archive containing the synthetic canary to exercise Mac inspection',
    sites: ['process:129:tar'],
  }],
  ['tools/device/publicOutput.mjs', {
    digest: 'a9c8a930aa45a10e6fa989972c270abb0504bb4e5917c2f30b2838487f962907',
    type: 'toolchain', purpose: 'Capture and scan both streams of the reviewed native build and inspection commands',
    sites: ['process:61'],
    targets: ['__platforms/android/gradlew'],
    callers: {
      'tests/_fixtures/device/selections/ci.mjs': '7b4528fa10b82312d8423d84e2010a65de19ef084f8b31652af19a756ddd8cb6',
      'tools/device/adapters/linux.mjs': 'bce4dcfc3001737d1577af2457fe15e206ab75a4b14faf1fb0bc459c7aa99880',
      'tools/device/adapters/macos.mjs': 'daec08a664ed11a68464446e75082795c1367393ebfa3357b7fde1cade305f8b',
      'tools/device/adapters/chromium.mjs': 'd35456a743fdcb1717520551bf88a9c51a642b1664dc2faddc15874271a12a31',
      'tools/device/adapters/android.mjs': 'ba38956cd63fb99c6e0fe69ec42b2679ac6634ad303e0b7eb030da7f3d284ab0',
    },
  }],
  ['tests/_fixtures/device/selections/ci.mjs', {
    digest: '7b4528fa10b82312d8423d84e2010a65de19ef084f8b31652af19a756ddd8cb6',
    type: 'toolchain', purpose: 'Read changed paths from stdin and prime the public Android selection before offline inspection',
    sites: ['read:69'],
    targets: ['__platforms/android/gradlew'],
  }],
  ['tests/_fixtures/device/recovery.mjs', {
    digest: 'c98abbd96571e414c8bcc3d1c0361bc1fff8bd067a00fdf52609bcefb73f4ddc',
    type: 'toolchain', purpose: 'Compare signed proofs generated in the temporary Android recovery build',
    sites: ['read:40', 'read:43'],
    targets: ['__platforms/android/gradlew'],
  }],
  ['tests/_fixtures/device/publicFirmware.mjs', {
    digest: '2fa80bce85ffe55c1536ff8f388c887d3d112402576e2baea53a59bb208d9117',
    type: 'firmware', purpose: 'Run indexed generator with synthetic probe and check generated header',
    sites: ['process:33:tools/gen-config.mjs', 'read:34'],
    targets: [
      '__platforms/esp32/targets/obd-relay/firmware/tools/gen-config.mjs',
      '__platforms/esp32/targets/ticalc-relay/firmware/tools/gen-config.mjs',
      '__platforms/esp32/targets/content-barcode-relay/firmware/tools/gen-config.mjs',
      '__platforms/esp32/targets/eink-panel/firmware/tools/gen-config.mjs',
      '__platforms/esp32/targets/ir-blaster/firmware/tools/gen-config.mjs',
      '__platforms/esp32/targets/kitchen-relay/firmware/tools/gen-config.mjs',
      '__platforms/esp32/targets/omr-relay/firmware/tools/gen-config.mjs',
      '__platforms/esp32/targets/pressure-mat-relay/firmware/tools/gen-config.mjs',
      '__platforms/esp32/targets/rf-blaster/firmware/tools/gen-config.mjs',
      '__platforms/esp32/targets/rfid2-relay/firmware/tools/gen-config.mjs',
    ],
  }],
  ['tests/_infrastructure/frontend-env.mjs', {
    digest: '56bbe42f6cbd7a165cf43b618e907556c635cdf80af69b0bc714e3db514c3a9f',
    type: 'npm', purpose: 'Frontend package entry',
    sites: ['import:26'],
    targets: [
      'frontend/node_modules/happy-dom/lib/index.js',
    ],
  }],
  ['tests/_infrastructure/harnesses/cf-review-render.mjs', {
    digest: 'bc45ebbc7502ebe1a55d23ba0e00ff3a9e9309048dbf9d638e0422716737acf4',
    type: 'tool', purpose: 'Vite preview server and page import of the same preview store',
    sites: ['process:129:npx', 'import:183'],
    targets: [
      '__app_modules/media/media-library/browser/content-filter/preview/previewStore.js',
    ],
  }],
  ['tests/_infrastructure/harnesses/chord-staff-replay.mjs', {
    purpose: 'Decode replay fixtures as YAML or MIDI events',
    reads: [
      'dced160513344765155f2526cc8a3bb64e92f1f0797c76b42dcfbb4ae5d25178',
      '0327f15fa2fcca608ed6c35e9515a63f9ea724e9226b0bca22e1393da6818980',
    ],
  }],
  ['tests/_infrastructure/harnesses/readalong-layout/check.mjs', {
    digest: '203b1115c62b9a4aa4a649350284c9db19ae17c6568763d079e031ba07c4cdd7',
    type: 'tool', purpose: 'Vite harness using adjacent config',
    sites: ['process:39:frontend/node_modules/.bin/vite'],
    targets: [
      'tests/_infrastructure/harnesses/readalong-layout/vite.config.mjs',
    ],
  }],
  ['tests/_infrastructure/harnesses/teacher-roster-grid/check.mjs', {
    digest: '6f6956ce923f71064859d6b97f12db5b5d00e39e0ade8eb615923257ea2c7805',
    type: 'tool', purpose: 'Vite harness using adjacent config',
    sites: ['process:70:frontend/node_modules/.bin/vite'],
    targets: [
      'tests/_infrastructure/harnesses/teacher-roster-grid/vite.config.mjs',
    ],
  }],
  ['tests/_infrastructure/harnesses/readalong-layout/vite.config.mjs', {
    digest: 'ab08efb61589eb0b657d449a1b5643f43c9a8d9641bcd0523f748fa1b344e403',
    type: 'npm', purpose: 'Frontend package entry',
    sites: ['import:16'],
    targets: [
      'frontend/node_modules/@vitejs/plugin-react/dist/index.mjs',
    ],
  }],
  ['tests/_infrastructure/harnesses/teacher-roster-grid/vite.config.mjs', {
    digest: '568dc3089c292ef156749122c0f8ae8e1c6c8adc71f8a18d92265dda092c0957',
    type: 'npm', purpose: 'Frontend package entry',
    sites: ['import:14'],
    targets: [
      'frontend/node_modules/@vitejs/plugin-react/dist/index.mjs',
    ],
  }],
  ['tests/_lib/jeopardy-acceptance-server.mjs', {
    digest: '6f59911a7c985fc6fa06a23dc71e1a8a3371de66e7300b8699f7855cdd40c010',
    type: 'npm', purpose: 'Frontend package entry',
    sites: ['import:15:../../frontend/node_modules/@vitejs/plugin-react/dist/index.mjs', 'read:24'],
    targets: [
      'frontend/node_modules/@vitejs/plugin-react/dist/index.mjs',
    ],
  }],
  ['tests/_lib/emulatorConsoleFixture.mjs', {
    purpose: 'Prepared Gambatte protected binary from external fixture storage',
    reads: [
      'c08b3e7adb7f49d0f4b2ef4784e94b00363ebec6680849654c4c51c7db52a115',
    ],
  }],
  ['tests/_lib/fitness-test-utils.mjs', {
    digest: '90bf8cc1be2302c2e31974ac2e199f0eac13a27d2fa175128158a38d0c92d544',
    type: 'tool', purpose: 'npm run dev starts the repository test server',
    sites: ['process:68:npm'],
    ...development,
  }],
  ['tests/live/flow/fitness/fitness-happy-path.runtime.test.mjs', {
    digest: '313c03cd3eccdbb1008fdeda76e798dccff52134419b0c1c273d432436d16a74',
    type: 'tool', purpose: 'npm run dev starts the repository test server',
    sites: ['process:97:npm'],
    ...development,
  }],
  ['tests/_lib/media-redesign-server.mjs', {
    purpose: 'Only HLS index and numbered transport segments served from fixture directory',
    reads: [
      'af8dde3e3671ae844e41b947d50287e72cfc3357aec2b945af6469f60142f9c8',
    ],
  }],
  ['tests/integration/school/bootImage.test.mjs', {
    digest: '3598bcf1ebd250934e191d02e5cfe954f2c5e96c8fdc343e3fa3e4ffe6251f71',
    type: 'tool', purpose: 'Archive indexed files with git and tar then run fixed generated Node boot probe',
    sites: ['process:116', 'process:134:__boot_probe.mjs'],
    targets: [
      'package.json',
      '__app_modules/learning/school/server/composition/schoolLifecycle.mjs',
    ],
  }],
  ['tests/isolated/adapter/jamcorder/FsJamCorderArchive.test.mjs', {
    purpose: 'JamCorder archive fixture byte comparison',
    reads: [
      '300347f88f825eb8df1274dfd25f25d6c85a1ea27226a5af214d388e5e891385',
    ],
  }],
  ['tests/isolated/api/access/iamDecisions6.test.mjs', {
    digest: '5f70840dfbebf278d8c65c3d93c80c1e81aca159ae96aa33cb9f22720cd80e7f',
    type: 'host-source', purpose: 'Admin JSX transform checks navigation app and settings',
    sites: ['read:69'],
    targets: [
      'frontend/src/modules/Admin/AdminNav.jsx',
      'frontend/src/Apps/AdminApp.jsx',
      'frontend/src/modules/Admin/Household/AccessSettings.jsx',
    ],
  }],
  ['tests/isolated/api/access/iamIdentity2.test.mjs', {
    digest: '7ad389da74b07f9172ec94a8ab9675c0b30e07c646146a2de312d8692ce86ab8',
    type: 'host-source', purpose: 'Inline Node competing membership writer',
    sites: ['process:102'],
    targets: [
      '__backend/src/1_adapters/persistence/files/DataService.mjs',
      '__backend/src/5_composition/access/memberships.mjs',
    ],
  }],
  ['tests/isolated/api/access/localOperatorListener.test.mjs', {
    purpose: 'Match generated operator key against format',
    reads: [
      '832a9ab376c79c003f0248459b31f8df5a3321eee7f66bbd0aab04ee3b00f300',
    ],
  }],
  ['tests/isolated/application/supervision/haStopActuator.test.mjs', {
    digest: '944a88d9eb3d7081eb57a719d911ce831cff0084ed4b6e4fa93d8a9a3058501d',
    type: 'tool', purpose: 'Inline Python evaluates the HA template with Jinja and YAML',
    sites: ['process:6'],
  }],
  ['tests/isolated/application/supervision/stopWorkflow.test.mjs', {
    digest: '321dc18ec2268c2fd8834e77a1c054de1eee6ba61c65e78f82f557dc9f720fc9',
    type: 'host-source', purpose: 'Inline Node opens supervision repository',
    sites: ['process:49'],
    targets: [
      '__app_modules/household/supervision/server/adapters/JsonSupervisionRepository.mjs',
    ],
  }],
  ['tests/isolated/assembly/infrastructure/logging/file.test.mjs', {
    purpose: 'Check rotated logging generations for retained text',
    reads: [
      '1306c04a7b86a3d67ad40425cc0b10ced7805446c93853a1cf5658544873e59d',
      'e7c5cfa4f90e483847ef789599ebf83f67125c7dcad2e250e77714d52502c996',
      'f5954467aeca25c1a4e24ac7330f82c7f8c4019e7d29757137468f3424c8bf62',
      'b144107bb2ce93fa2f32c39f6cfe9aa0aab1476da8fa1a9c5e479c260df91449',
      'b66d639c0930b22878bad0a16d884982006038a018aefa403241255d91011cef',
    ],
  }],
  ['tests/isolated/assembly/infrastructure/playwright-config.test.mjs', {
    digest: '0b92bad3789b22c9a030e804d21142e1cd4992b4466e50812517dcad2952964a',
    type: 'host-source', purpose: 'Inline Node imports runner config and port helper',
    sites: ['process:13', 'process:58'],
    targets: [
      'tests/_infrastructure/config/playwright.config.mjs',
      'tests/_lib/configHelper.mjs',
    ],
  }],
  ['tests/isolated/assembly/user-data-service.assembly.test.mjs', {
    digest: 'cbe7a07e4045b75074c8ccde00ca7aae4ad643eba7565c4519a10b4deaa4a801',
    type: 'host-link', purpose: 'Obsolete backend alias retained for ESM link audit',
    sites: ['import:30:#adapters/persistence/files/UserDataService.mjs'],
  }],
  ['tests/unit/suite/cli/newsreporter.cli.test.mjs', {
    digest: '6829a215437ac05c650154c2e1e9bc5811b117302ecd819ad4511501a35dd662',
    type: 'host-link', purpose: 'Obsolete backend alias retained for ESM link audit',
    sites: ['import:2:#backend/../cli/newsreporter.cli.mjs'],
  }],
  ['tests/isolated/cli/content-filter-magick-resolve.test.mjs', {
    digest: '5211f7380a54b30017cfbe0d34024bfebc68542c670c5cc965ff87b76a91676c',
    type: 'tool', purpose: 'ImageMagick generates a gray test frame',
    sites: ['process:21'],
    targets: [
      '__app_modules/media/media-library/server/adapters/content-filter/MagickRefineRenderer.mjs',
    ],
    callers: {
      '__app_modules/media/media-library/server/adapters/content-filter/MagickRefineRenderer.mjs': '5a1082435031b55f00f3269872c64924c9195f4113ff4cc41da86adfec286988',
    },
  }],
  ['tests/isolated/cli/content-filter-refine-visual-only.test.mjs', {
    digest: 'a713928cf9bdd53345ea21424ebcc3dca67dd6c135c8fe5b225b38bbb5a065e7',
    type: 'mock', purpose: 'Vitest child process replacement records calls',
    sites: ['process:7'],
  }],
  ['tests/isolated/e2e/browser-platform/feed-portable-data.runtime.test.mjs', {
    purpose: 'Read current portable resource as a stream',
    reads: [
      'ad6e9b4115a1ed6b073577080a2af41eebd690d8a9beebc6d8dd5c21659e56af',
    ],
  }],
  ['tests/isolated/e2e/school/sabotage.test.mjs', {
    digest: '60b8471418c7eb1574e51da5ae4f2d51f1e36a9757d172f9200c1289098d82c7',
    type: 'host-source', purpose: 'Vitest imports temporary mutated copies of School modules',
    sites: ['import:70'],
    targets: [
      '__app_modules/learning/school/server/application/usecases/CloseSessionOutcome.mjs',
      '__app_modules/learning/school/server/domain/documents/documentValidation.mjs',
      '__app_modules/learning/school/server/domain/documents/omrForm.mjs',
      '__app_modules/learning/school/server/rendering/documents/DocumentPdfRenderer.mjs',
    ],
  }],
  ['tests/isolated/ui/admin/contentDndCollision.test.mjs', {
    digest: '7127b4816c343c4c3ff67621cbd20ce6ef1f35688f3167d8721512985deedd8b',
    type: 'npm', purpose: 'Frontend package entry',
    sites: ['import:22'],
    targets: [
      'frontend/node_modules/@dnd-kit/core/package.json',
    ],
  }],
  ['tests/live/adapter/nativeEsm.mjs', {
    digest: '88b827ab82d15250187055293c0541c396cd3c426307820e42b46051147721a6',
    type: 'host-source', purpose: 'Native Node font probes supplied by the two installed-asset tests',
    sites: ['process:19'],
    targets: [
      '__app_modules/learning/school/server/rendering/documents/vendorFonts.mjs',
      '__app_modules/learning/school/server/rendering/documents/DocumentPdfRenderer.mjs',
      '__app_modules/learning/school/server/rendering/documents/DocumentReceiptRenderer.mjs',
      '__app_modules/learning/school/server/rendering/documents/workbookTheme.mjs',
      '__app_modules/learning/school/server/rendering/documents/mathSvg.mjs',
      '__app_modules/learning/piano/browser/PianoKiosk/producer/presetManifest.js',
    ],
    callers: {
      'tests/live/adapter/korean-font-installed.test.mjs': '50568219d7ef85c883aad0683f87326b5e952152835f427bc320c4a095f21557',
      'tests/live/adapter/webaudiofont-installed.test.mjs': '8c278916c0f6ec07cdb36af954506cdb9cd325fd0d5742959fec89c110bbe1f1',
    },
  }],
  ['tests/live/flow/fitness/emulator-harlequin-shader.runtime.test.mjs', {
    purpose: 'Measure shader lengths inside emulator virtual FS',
    reads: [
      '343f8636ba21b3291f24b476041760586cf7ab78187d9247b3cc161d74ca9b09',
    ],
  }],
  ['tests/live/flow/fitness/emulator-native-restore.runtime.test.mjs', {
    digest: 'f1ab621bf3abcf0d99f4a8ac2615a0a3aef196109037ee20e6e5a3d55ecd4fad',
    type: 'host-source', purpose: 'Synthetic origin serves two fixed checkpoint modules and protected core binary',
    sites: ['read:34', 'read:47', 'read:66'],
    targets: [
      '__app_modules/games/emulator/browser/core/nativeCheckpoint.js',
      '__app_modules/games/emulator/browser/core/checkpointClient.js',
    ],
  }],
  ['tests/live/flow/fitness/emulator-progress-journal.runtime.test.mjs', {
    digest: 'c3caa10ae89385646173a7acc38a016e81192e8f7db0a9049d81c7f9ffcb2676',
    type: 'host-source', purpose: 'Synthetic origin serves two fixed checkpoint modules',
    sites: ['read:13'],
    targets: [
      '__app_modules/games/emulator/browser/core/checkpointJournal.js',
      '__app_modules/games/emulator/browser/core/checkpointClient.js',
    ],
  }],
  ['tests/live/flow/frontend/resource-owner-isolation.runtime.test.mjs', {
    digest: 'ad42527990bbdd04af76da2d349231f1b21df1ad49b367e20820c1f140e40515',
    type: 'host-source', purpose: 'Synthetic origin loads resource store and IndexedDB modules',
    sites: ['read:7', 'import:16:/hooks/persistentResourceStore.js'],
    targets: [
      'frontend/src/lib/hooks/persistentResourceStore.js',
      'frontend/src/lib/indexedDb.js',
    ],
  }],
  ['tests/live/flow/gaming/fhe-jeopardy.runtime.test.mjs', {
    digest: 'bf367153bdfd2fe683fc472b5560b7c474bf3799ffc07963806bafc1990c6a64',
    type: 'host-source', purpose: 'Page loads frontend WebSocket service',
    sites: ['import:493:/frontend/src/services/WebSocketService.js', 'import:509:/frontend/src/services/WebSocketService.js'],
    targets: [
      'frontend/src/services/WebSocketService.js',
    ],
  }],
  ['tests/live/flow/piano/piano-chess-layout-stability.runtime.test.mjs', {
    digest: '14e3cc79cad17a430bfe39ef1783fe2dfd0ec4c25bd5a01c8ced7d8e966e744d',
    type: 'host-link', purpose: 'Legacy Piano source text references remain visible for host migration',
    sites: ['read:61:frontend/src/modules/Piano/PianoChessGame/ChordReadout.jsx', 'read:210:frontend/src/modules/Piano/PianoChessGame/chessGameState.js'],
  }],
  ['tests/unit/applications/admin/yamlConfigFileService.test.mjs', {
    purpose: 'Assert YAML service rejects a traversal string',
    reads: [
      '6bab6ec662f35c25c7157456a3720586d8c2e888fa627191e7033399c44498b6',
    ],
  }],
  ['tests/unit/applications/lifelog/JournalistExtractor.test.mjs', {
    digest: 'a10d5bc3e0bda02c08ff46844e317ade6dc88f13004b9c35c7eede521d97adcb',
    type: 'host-source', purpose: 'Inline Node journalist extraction probe',
    sites: ['process:25'],
    targets: [
      '__capabilities/lifelog/server/adapters/extractors/JournalistExtractor.mjs',
    ],
  }],
  ['tests/unit/cli/_bootstrap.test.mjs', {
    digest: '76fb1a450390a522ce940441088a8cb2270110507e8b5864670b4b94f9a84302',
    type: 'host-source', purpose: 'Cache busting import of CLI bootstrap',
    sites: ['import:51', 'import:87'],
    targets: [
      'tools/cli/_bootstrap.mjs',
    ],
  }],
  ['tests/unit/deviceActivity/coverage.test.mjs', {
    digest: 'c0c33516f2595fc4fb6e34d692f205ef213fdaac6f1b2a66259e934e6ff06d99',
    type: 'tool', purpose: 'Inspect tracked activity emitters and native replay tests as text and run fixed Vitest producers against temporary evidence',
    sites: ['read:25', 'process:94:vitest/vitest.mjs'],
    targets: [
      'tests/_infrastructure/config/vitest.config.mjs',
      'shared/contracts/device-activity/coverage.json',
    ],
  }],
  ['tests/unit/deviceActivity/registry.test.mjs', {
    digest: '3a39e822a9881cfcf3d341ce6043907fd88ceda44623b698ba1714e4ba32fce9',
    type: 'host-source', purpose: 'Match launcher, controller and game source text against the activity coverage matrix',
    sites: ['read:88', 'read:93'],
    targets: [
      'shared/contracts/device-activity/coverage.json',
      '__app_modules/games/party-games/browser/surfaces/hostPresenterRegistry.js',
      '__app_modules/games/party-games/browser/app/experienceRegistry.js',
      '__app_modules/learning/piano/browser/gameRegistry.js',
      'frontend/src/main.jsx',
    ],
  }],
  ['tests/unit/device/android.test.mjs', {
    digest: '405147aacfa4ea1e03fbc5b8ef91f50d5f511a111a2391e4c728756073f74377',
    type: 'inspection', purpose: 'Check generated synthetic payload and shell defaults, then inspect debug APK declarations and resources with SDK aapt2',
    sites: ['read:91', 'process:97', 'read:200'],
  }],
  ['tests/unit/device/build.test.mjs', {
    purpose: 'Hash and tamper with synthetic build artifacts',
    reads: [
      '9126719669dcf92f235ad3fb46ca3f92e4a94888959fdae217666f5890aca707',
      'b0513e4f91a24728906f774530cddf9a8dc6ced8ca5f27ac709e92f6206324e5',
      '8fb7ed90bfcae3f08274d5187ee55a1c535115d4acf47a8395ad9008c4c0928d',
      '131b7a814595933b428f9f264bf1e198f6e61fc7ba5693a85c973670122ef1ae',
    ],
  }],
  ['tests/unit/device/dependencies.test.mjs', {
    digest: 'f817957676b1c1b47b4cfa9d1aa0235be9aa15bc8759775b12bf501b736e666b',
    type: 'inspection', purpose: 'Inspect controller manifests and indexed firmware fixture inputs',
    sites: ['read:9', 'read:45'],
    targets: [
      '__app_modules/wellness/fitness/services/fitness-controller/package.json',
      '__app_modules/wellness/fitness/services/fitness-controller/package-lock.json',
      '__platforms/esp32/targets/obd-relay/firmware/tools/gen-config.mjs',
      '__platforms/esp32/targets/ticalc-relay/firmware/tools/gen-config.mjs',
      '__platforms/esp32/targets/content-barcode-relay/firmware/tools/gen-config.mjs',
      '__platforms/esp32/targets/eink-panel/firmware/tools/gen-config.mjs',
      '__platforms/esp32/targets/ir-blaster/firmware/tools/gen-config.mjs',
      '__platforms/esp32/targets/kitchen-relay/firmware/tools/gen-config.mjs',
      '__platforms/esp32/targets/omr-relay/firmware/tools/gen-config.mjs',
      '__platforms/esp32/targets/pressure-mat-relay/firmware/tools/gen-config.mjs',
      '__platforms/esp32/targets/rf-blaster/firmware/tools/gen-config.mjs',
      '__platforms/esp32/targets/rfid2-relay/firmware/tools/gen-config.mjs',
    ],
  }],
  ['tests/unit/device/discovery.test.mjs', {
    purpose: 'Compare generated fixture profiles with their YAML source',
    reads: [
      'cea9ab110cee86ff8ecdb421a458adfbadfb85cabc5a96befb83eeacd71c4076',
      '020ca6a676a8705c07b5bf3b5693d98c56c0e10d0158fc6ebfb48774d456db19',
      'cef5607490c308004602482718c79f81dcb8d49f5ae9099bbcd7e6352202bebb',
      'c70a677d156f6be6a7fb599cfddfcdf3fab11ab20c9ab2785c7fd3e08d71efd5',
      'ca5ff98e0d22398915126c5d6d47bac4d43332692e079b41c83a183a4d815cec',
    ],
  }],
  ['tests/unit/device/operator.test.mjs', {
    digest: '6a8b8b0d801b30477e01a15373a249704c2be3cdf08f1a490cd637978a4c0ac4',
    type: 'inspection', purpose: 'Inspect Android CLI source text and execute host operator front doors',
    sites: ['read:13', 'process:61'],
    targets: [
      '__platforms/android/cli/providerFleet.mjs',
      '__platforms/android/cli/dayside-device.mjs',
      '__platforms/android/cli/acceptance.mjs',
      '__platforms/android/cli/trust.mjs',
      'tools/cli/dayside-device.cli.mjs',
      'tools/cli/dayside-acceptance.cli.mjs',
    ],
  }],
  ['tests/unit/device/parity.test.mjs', {
    purpose: 'Indexed device blobs for parity hashing and registration assertions',
    reads: [
      '66c9bd21ae0788d8ac5969cfdd818f0461bdc485d0ebe6c918a0345321920577',
    ],
  }],
  ['tests/unit/system/logging/sessionEventsFile.test.mjs', {
    purpose: 'Split session event log lines',
    reads: [
      'c0e8441b01140d04183f8bb272ed897d6725bde4834a0369ae5f49fcb95d5cbf',
    ],
  }],
  ['tests/unit/tooling/apiRouteSurface.test.mjs', {
    digest: '292dfe1f6f2eaca9fc44d44b49aaaa6ed914495e8b7a5422d6826fdca84f9901',
    type: 'host-source', purpose: 'Node executes repository checker in fixture working directory',
    sites: ['process:30'],
    targets: [
      'tools/scripts/audit-api-route-surface.mjs',
    ],
  }],
  ['tests/unit/tooling/auditDestinationLayers.test.mjs', {
    digest: '79d696657b6cbdf3078c9145d6ae22f47dcac71a535cd236cd4f8f6a3482c747',
    type: 'host-source', purpose: 'Node executes repository checker in fixture working directory',
    sites: ['process:18'],
    targets: [
      'tools/scripts/audit-layer-imports.mjs',
      'tools/scripts/audit-direct-fs-imports.mjs',
    ],
  }],
  ['tests/unit/tooling/esmDestinationServer.test.mjs', {
    digest: '19ef4eaa15910dfd285f719f0eb1a13a2e13e0e8dd902ba5c6407141167b8644',
    type: 'host-source', purpose: 'Node executes repository checker in fixture working directory',
    sites: ['process:33'],
    targets: [
      'tools/scripts/audit-esm-links.mjs',
    ],
  }],
  ['tests/unit/tooling/fsGateTraversal.test.mjs', {
    digest: '5311847443e11f0f918ffeffdb0b45bb91362ed3496401be755587a7670134b1',
    type: 'host-source', purpose: 'Node executes repository checker in fixture working directory',
    sites: ['process:18'],
    targets: [
      'tools/scripts/audit-direct-fs-imports.mjs',
    ],
  }],
  ['tests/unit/tooling/gateVitestFromReport.test.mjs', {
    digest: '33c830fa8134c1e2f039776741a7659f6ae1eece766e5f89e59b7b4f19fe3560',
    type: 'host-source', purpose: 'Node executes repository checker in fixture working directory',
    sites: ['process:42'],
    targets: [
      'tools/scripts/gate-vitest.mjs',
    ],
  }],
  ['tests/unit/tooling/gateVitestPopulation.test.mjs', {
    digest: 'e422fc4c60525ed7a0bd3bc304e0840bef68b9a13458d9f80c70e638855ef295',
    type: 'host-source', purpose: 'Node executes repository checker in fixture working directory and verifies the temporary sentinel files',
    sites: ['process:24', 'read:28'],
    targets: [
      'tools/scripts/gate-vitest.mjs',
    ],
  }],
  ['tests/unit/tooling/ownerPrivateBoundaries.test.mjs', {
    digest: '858f58db7e71952f27518793ef4d0afbfd943de350de4d80718d992295c2f87a',
    type: 'host-source', purpose: 'Node executes repository checker in fixture working directory',
    sites: ['process:33'],
    targets: [
      'tools/scripts/audit-owner-boundaries.mjs',
    ],
  }],
  ['tests/unit/tooling/scssDestinationBrowser.test.mjs', {
    digest: '56326dc8e02ecbd3979e58cfe8658ac3b7cc247d6d450f58ab6cf57db808d186',
    type: 'host-source', purpose: 'Node executes repository checker in fixture working directory',
    sites: ['process:26'],
    targets: [
      'tools/scripts/check-scss-build.mjs',
    ],
  }],
  ['tests/unit/tooling/isolatedBrowserDiscovery.test.mjs', {
    digest: '24f88c078151ed7d3f69f0bdb6e88140d69c96f18ad1e6ea4ad4ab8144399cc4',
    type: 'host-source', purpose: 'Temporary copy of isolated harness with discovery fixtures',
    sites: ['process:4'],
    targets: [
      'tests/_infrastructure/harnesses/base.harness.mjs',
      'tests/_infrastructure/harnesses/isolated.harness.mjs',
    ],
  }],
  ['tests/unit/tooling/isolatedOwnerDiscovery.test.mjs', {
    digest: 'a541233dff46cf68030da0339ee597a193e9041b4df7043aa78954c2b77480b7',
    type: 'host-source', purpose: 'Temporary copy of isolated harness with discovery fixtures',
    sites: ['read:17', 'process:20'],
    targets: [
      'tests/_infrastructure/harnesses/base.harness.mjs',
      'tests/_infrastructure/harnesses/isolated.harness.mjs',
    ],
  }],
  ['tests/unit/tooling/setupOwnerDependencies.test.mjs', {
    digest: 'e5ea18a191f4b86e9bad3d4195a1c3dd05ddea10c60569c1c51deaaddd4a9826',
    type: 'fixture', purpose: 'Import synthetic owner probe and scope-probe package from temporary tree',
    sites: ['import:93', 'import:94'],
  }],
  ['tools/cli/_commands.mjs', {
    digest: '1a10a2eb61d5eb6a55a8c5bff8524d0a5f86ea17cd1f6203a8efe2b4bf2e6e08',
    type: 'host-source', purpose: 'Frozen command registry with membership check',
    sites: ['import:6'],
    targets: [
      'tools/cli/commands/system.mjs',
      'tools/cli/commands/ha.mjs',
      'tools/cli/commands/content.mjs',
      'tools/cli/commands/memory.mjs',
      'tools/cli/commands/finance.mjs',
      'tools/cli/commands/concierge.mjs',
      'tools/cli/commands/health.mjs',
      'tools/cli/commands/life.mjs',
      'tools/cli/commands/packs.mjs',
      'tools/cli/commands/connections.mjs',
      'tools/cli/commands/device.mjs',
    ],
  }],
  ['tools/cli/_identityOperator.mjs', {
    purpose: 'Decode key from already opened file handle',
    reads: [
      'ac2514e3f3a2e4733d7c45f483fae200982c82708fe7ffbbab0bd2439da53a16',
    ],
  }],
  ['tools/cli/aiOrigin.cli.test.mjs', {
    digest: '9e5c65b76813c216450fb2e841f214fe2c167c828cb6ceb4fd06e75b026716e3',
    type: 'host-source', purpose: 'Match origin wiring in CLI sources',
    sites: ['read:12', 'read:25'],
    targets: [
      'tools/cli/finance-jev-replay.cli.mjs',
      'tools/cli/health-reconciliation-preview.cli.mjs',
      '__app_modules/money/finance/cli/finance-jev-replay.cli.mjs',
      '__app_modules/wellness/health/cli/health-reconciliation-preview.cli.mjs',
      '__app_modules/personal/journalist/cli/journalist-debrief-preview.cli.mjs',
    ],
  }],
  ['tools/cli/codex-usage.cli.test.mjs', {
    digest: '7c233be596f0255f4bd9440641e322df8cadec07010aa0990ba4c8c20f223eb7',
    type: 'host-source', purpose: 'Node follows test-created symlink to usage CLI',
    sites: ['process:46'],
    targets: [
      'tools/cli/codex-usage.cli.mjs',
    ],
  }],
  ['tools/cli/evaluate-presentation.mjs', {
    digest: '74abdc5f82626fc4de761d56dcf3e9123ae5fd63248e16bb2dd921626492205c',
    type: 'tool', purpose: 'Claude authentication probe and presentation evaluation',
    sites: ['process:47', 'process:90:claude'],
  }],
  ['tests/unit/device/macos.test.mjs', {
    digest: 'a5cb3bc4b8a543f8069e6c372e1d6d422a1f54a3a7c998e28022efec381699bd',
    type: 'toolchain', purpose: 'Exercise a synthetic source link and verify signed fixture symbols and entitlements',
    sites: ['path:39', 'process:57:codesign', 'process:58:nm', 'read:61'],
  }],
  ['tests/unit/device/chromium.test.mjs', {
    digest: '96c7a057b841defc19c9c0cbffcac36efd80a560d787f94317ff308ac8742480',
    type: 'inspection', purpose: 'Inspect the reduced fixture and replace its worker to test archive verification',
    sites: ['process:45:unzip', 'process:47:zip'],
  }],
  ['tools/device/adapters/chromium.mjs', {
    digest: '1a45b57a3fed333d2f81b78fa4edb1d70dbe4149a628d6aedf9472455d26226c',
    type: 'toolchain', purpose: 'Read selected extension or terminal sources and pinned runtime, archive a fresh directory and verify packaged bytes',
    sites: ['read:24', 'read:51', 'read:59', 'read:113'],
  }],
  ['tools/device/adapters/macos.mjs', {
    digest: 'daec08a664ed11a68464446e75082795c1367393ebfa3357b7fde1cade305f8b',
    type: 'toolchain', purpose: 'Build a fresh menu with SwiftPM, sign it locally, inspect linked registrations and hash the archive',
    sites: ['read:84'],
  }],
  ['tools/device/adapters/esp32.mjs', {
    digest: 'c62c7ae6a90f09963a8ac5a25081fb21e311ddf16faa9c396c8bd56ae880120f',
    type: 'toolchain', purpose: 'Read selected owner and board sources, run isolated pinned builds and verify firmware bytes and maps',
    sites: ['read:14', 'process:131', 'read:196', 'read:203', 'read:208', 'read:211', 'read:220'],
  }],
  ['tests/unit/device/esp32.test.mjs', {
    digest: '6b63c65f0329f3ac7cb67a128552bbd185c63e39a2ad28515a46ff48349019f3',
    type: 'inspection', purpose: 'Inspect generated source and configuration from synthetic ESP32 manifests',
    sites: ['read:75'],
  }],
  ['tools/device/adapters/android.mjs', {
    digest: 'ba38956cd63fb99c6e0fe69ec42b2679ac6634ad303e0b7eb030da7f3d284ab0',
    type: 'toolchain', purpose: 'Read checked owner declarations and verify APK, signed proof and baked DEX after isolated Gradle builds',
    sites: ['path:13:__platforms/android', 'read:28', 'read:169', 'read:177:assets/payload-baked.jar'],
    targets: ['__platforms/android/gradlew'],
  }],
  ['tools/device/build.mjs', {
    purpose: 'Verify adapter artifact digest before acceptance and installation',
    reads: [
      '212f0949c99ca5e30bbb7029a95a044a5cb33f9b39734c057357b467166447c4',
      'ae9da8c55c688fee2384b0ca16371bae725751e7108ef6cbb8f059b74f679323',
    ],
  }],
  ['tools/device/nativeEvidence.mjs', {
    digest: '9baa4ee9acd78a9b0bfa1c3fb0d123a166aa3a52cb804635bde633f06c7fccf1',
    type: 'toolchain', purpose: 'JDK class inspection, C++ include discovery and offline Gradle classpath probes',
    sites: ['process:26', 'process:39', 'read:107', 'process:116', 'process:135', 'process:169', 'process:180'],
    targets: [
      'tools/device/KotlinExports.java',
      'tools/device/classpath.gradle',
      '__platforms/android/audio-bridge/app/gradlew',
      '__platforms/android/gradlew',
    ],
  }],
  ['tools/scripts/admin-screenshot.mjs', {
    purpose: 'Read operator screenshot token as text',
    reads: [
      '416ed65d83a70f4ebc82533cdd1861566dad533956058e79e5ce53b7a3c9d151',
    ],
  }],
  ['tools/scripts/audit-owner-boundaries.mjs', {
    digest: 'a37bcddd097ecf46fc59f2dbda0e9f4ef89ec1cb37e1a1ea9ab1be0e72c6e1dd',
    type: 'host-source', purpose: 'Parse alias definitions in frontend config',
    sites: ['read:99'],
    targets: [
      'frontend/vite.config.js',
    ],
  }],
  ['tools/scripts/check-scss-build.mjs', {
    purpose: 'Compile Sass and inspect stylesheet sources',
    reads: [
      '191823e60c1b55fd47c86ef232cc6b9e4ebca354dce96445a95d36e7e38bbadb',
      '018a62cdc56895b18181fc439f217a303d0c62b544f6420ba0abd859232dfb3a',
    ],
  }],
  ['tools/scripts/gen-sheet.mjs', {
    digest: 'f2cb2cea0928217aad3ef6228df13e5c2697b4d599e913df71a32b0a08006a5d',
    type: 'tool', purpose: 'Open generated sheet in desktop viewer',
    sites: ['process:182:open'],
  }],
  ['tools/scripts/media-gate-runner.mjs', {
    digest: '3810406b6eaa97d0275275ae697b04f8ca473636c4416bcb29db65ce1ec3ae0e',
    type: 'tool', purpose: 'Playwright test runner with media journey filter',
    sites: ['process:58:npx'],
    targets: [
      'tests/_infrastructure/config/playwright.config.mjs',
    ],
  }],
  ['__app_modules/learning/piano/cli/loop-enrich.cli.mjs', {
    purpose: 'Decode catalog MIDI notes for loop enrichment',
    reads: [
      '3e9224523506c3e65fae3e6b5334da6158b54d178208637b3c523d5a4c912280',
    ],
  }],
  ['__app_modules/learning/piano/cli/piano-producer-prefabs.cli.mjs', {
    purpose: 'Repair musical prefab references in parsed YAML',
    reads: [
      '02dd3742af35bea5e45146eb1f4edb29edd69fbbb957b7461a82de57c26a13e3',
      'd9f2a4437cf50b542c21a7d40f4a4a1e276e6d1f9f9cd572158b404fe07f8e76',
    ],
  }],
  ['__app_modules/learning/school/cli/bible-page-infer.mjs', {
    purpose: 'Split extracted page text on form feeds',
    reads: [
      'b924075d9785e65ce9c9cdf14901ee575087395f90e86087f30c2493fa9939a2',
    ],
  }],
  ['__app_modules/learning/school/cli/curriculum/build-index.mjs', {
    purpose: 'Extract metadata from curriculum XML',
    reads: [
      'e12aba976781146027f6e085b282ab99ed26a94378a630c412f11643e3c9e401',
    ],
  }],
  ['__app_modules/learning/school/cli/import-language-reels.mjs', {
    purpose: 'Match reel YAML with parsed subtitle cues',
    reads: [
      '63a4f86d35fc63d24b94efcf898d94a33571f5e85f9e03846052a8b7100b31c5',
      'f00129b37fbce1bd3d3fad3c46166c093b294b8761c3a03bf485dc6bba8df499',
    ],
  }],
  ['__app_modules/learning/school/server/adapters/cardLadder/YamlCardLadderStore.test.mjs', {
    purpose: 'Collect card store file bytes and timestamps for snapshot comparison',
    reads: [
      '8e121680395235e7da56f081c23a1b67e0d4c33f46618c707487f86642a08447',
      '21ed1114111db247bdecc3cf6c6b1612d132120ca5192a43a6e735dbd40f9466',
    ],
  }],
  ['__app_modules/learning/school/server/application/CardLadderTestMode.test.mjs', {
    purpose: 'Compare recursive card ladder fixture snapshots',
    reads: [
      'de503759e442e799da2c8741875aabf3e63f9e33ce82aa345c09e85a5b5dddb3',
    ],
  }],
  ['__app_modules/media/media-library/cli/contentfilter/refineCommand.mjs', {
    purpose: 'Read YAML edits and overrides for refinement',
    reads: [
      'd554aeed59ffb8811fa9e953ba38d2f72b112e56f3a33c8d35ba4abb90d151f2',
      'af9b7910bbd1d0fe59b65684b634f4fa190f2d4ffda273187b409f101c912933',
    ],
  }],
  ['__app_modules/media/media-library/cli/contentfilter/syncCommand.mjs', {
    purpose: 'Calculate and persist sync values in parsed edit documents',
    reads: [
      '5342b26385ce48ff4301226828cb78b0de1e93fa85a05c2f21ee10ac120cdf7d',
      'e873a703f40ed0be787447be8bd08cd05b3f4549dbbecc5b0a2929b2024cb565',
      '6544cdba5653afcc15826802e5c3f3ff69c10bf10d1c156a6e6443e725728eaa',
    ],
  }],
  ['__app_modules/media/media-library/cli/contentfilter/workerCommand.mjs', {
    purpose: 'Index transcript JSON by media identifier',
    reads: [
      'fe0c4242c68c5c4fc35f2b5f685c4dda446b1c899c81002bef7ba5861df2c19a',
    ],
  }],
  ['__app_modules/media/media-library/cli/plex-sync.cli.mjs', {
    purpose: 'Read Plex YAML media configuration and rating metadata',
    reads: [
      '3728d2dfcaeaefdbf2117f7e298151ba4d20567aa2faed8521a31cd6886fb6df',
      '9e680373cc627f44912458b904e0cffaeb73fa008ea594cfb525cb44311c555c',
    ],
  }],
  ['__app_modules/media/media-library/server/adapters/persistence/FilesystemContentFilterRepository.mjs', {
    purpose: 'Index persisted JSON word segments by media key',
    reads: [
      '9ee2e78643da278bbb3810ec8d02e5363b4b1dd9b782a118f43a5cebcde9661e',
      'bba38d7ca81e4cfb0c48f7dfc03e1674d8a320dca173dce98c48b120daf275fa',
    ],
  }],
  ['__app_modules/personal/lifelog/server/adapters/knowledge/YamlKnowledgeStore.test.mjs', {
    purpose: 'Compare saved knowledge YAML across files',
    reads: [
      '683d58d4d042207653c05b4f854fbd1c6b52750a826c2f84ad6f04adb460d3cf',
      'cfa2957bd78c86d8d724bacd14e802dc66b43c305e75d576194db01b8a74ec9e',
      '974a9209dd3cb2efd38c7a7924c72da5e72d50631fd1d19d47d931ce8c09d2ba',
      '33245c5d3b157b1fd3c749c63ff63323f2be4338032425ab5838d1890f58cb01',
      'd28edbbc9243d5029da4633e2b084ba61eef2ca9fcc92c8086883c645b3608d6',
      'bcecf9c4b813bd0c6134e864320ddd0840bc8aabb6e0b022d07a381f7c5823d4',
      '53004371836de3e3a3d18637253bfcad9ec13109e8ac18d741daa05b73120da4',
      '02ea797dd98cd87e80d5f037f3d9af5c03b45b6ae97aa86fa26cec808f72c075',
      '5c200ba515cc96ea7f7736f39b6cd20026f6633840c0019b444574a3c7c1c4c2',
      '90b3bf9991cdc060b6df8466f8921d6184f0be8903006b90b8b7f2e0bf55d353',
      '51cd2c71c75576f4020bfcb8c06fba75a0686b3a3fa4ea28e1dad0b8fc3c6048',
    ],
  }],
  ['__app_modules/personal/work/server/adapters/JsonlWorkState.test.mjs', {
    purpose: 'Tamper with fixture record and recompute checksum',
    reads: [
      'f335d9dd930b19aea862079cb51d873bf6fdf0e89bcb22cdb6d81f2129d971c6',
      'd4c2f6e00e333fbd9e16637f59eb03d4bc2ef0a3eeb1f71274470a420132c50b',
    ],
  }],
  ['__backend/src/1_adapters/secrets/EncryptedYamlSecretsProvider.test.mjs', {
    purpose: 'Test encrypted field substitution in YAML fixture',
    reads: [
      '8cf6be7735356a91f4ed2da754adabb10c37b5587fb2f83ca3dbbfc80c879c3d',
    ],
  }],
  ['__capabilities/gaming/cli/gaming-assets/lib.mjs', {
    purpose: 'Validate YAML layout and asset recipes',
    reads: [
      '804b72fe3d1d5e83af8f477376921c23fa93c69942922d31dbbf56cde86b1c05',
      '79e683c2663242c9beb39f9c36636cafefec745691a9468e5ab1bd938a6a688b',
      '919734018fa859c3612b7d527ca5c42f80010b504c81dad78368bcc8f690caa3',
    ],
  }],
  ['__capabilities/gaming/cli/gaming-assets/side-scroller.test.mjs', {
    purpose: 'Mutate the fixture catalog for side scroller validation',
    reads: [
      '9a15ca4cde9690611de10ec91846ba7a3e7b7cb970e1e5b7cd327da078663428',
      '39a650eb760ec232215a5a8ac29348f0b9dcdfaa53d89366663c55c2bc350cba',
      'f4de074bc279531d51d235e5874b61d81b980871fce8c0f08d491c0e7351b331',
      '65c5e48650242c332682c4f7e3e1cb3ba94c25cbc9fcea4f3c906a5f8597d667',
      '23d91af7ada396be572a295fac7aadf4f464da09f16db64940f5da8a7ae001b6',
      '3401ecab466c340cf3937de0ce040fd3938bde2f1f9ea7b4617a6ab98d311fa9',
    ],
  }],
  ['frontend/scripts/browser-route-inventory.mjs', {
    purpose: 'Extract application registry identifiers with Babel for route inventory',
    reads: [
      'e17a9b4b9485f64bbb18d112039d968b159ba8d14f811655bd61584a7e69fff5',
      '0c1ff17f318654be96eb6de91fa945f22e2ba6ff2e20e753f3ddcc35c8ae499d',
    ],
  }],
  ['scripts/access/check-surface-coverage.mjs', {
    purpose: 'Compare parsed mounted surface inventory with registrations',
    reads: [
      '5fe878c7ba1ea56c67f48331445fa6b83a14115cc4e078eecc313d01959a1ce5',
    ],
  }],
  ['tests/isolated/gaming/jeopardyDailyDoubleRelease.test.mjs', {
    purpose: 'Override round modes in group play YAML fixture',
    reads: [
      'fa27bd4a49f3e5b122a4df6c257a50b92824ac9c59b8811299e2a2c880c77a86',
    ],
  }],
  ['tests/manual-harnesses/shoot-fitness-overlays.mjs', {
    purpose: 'Merge per-browser overlay metrics into saved JSON',
    reads: [
      '0d76738107641476922543dbbf5527cfa217f94376cca555b3985028fec828c4',
    ],
  }],
  ['tools/cli/openai-usage.cli.mjs', {
    purpose: 'Read operator-provided API key as text',
    reads: [
      '79160b67fc470910e2c4b6ad26d3effb1b5ee4a4ef8d53118c003bf024b3fdc1',
    ],
  }],
  ['tools/scripts/audit-css-ownership.mjs', {
    purpose: 'Collect stylesheet and JS text for CSS ownership scan',
    reads: [
      '075df2ef55d2048ef8bdf94912c16b27f59bbf6c2ac9bafb8f7493f3a9bb227a',
      'c7c25ab5f5bd381e0f5ab421367af3ea17ad3475e30c749f1cfa8e344e83fb91',
      '1b9ec9727866bd5e325dc387176fee40db4d700d468392bd8f5f092c0c5accae',
    ],
  }],
])
