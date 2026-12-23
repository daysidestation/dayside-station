// Reviewed source bytes bind each site to its callers, argument construction,
// working directory and consumers. Paths use the destination namespace.
// Inputs are relative to the caller unless prefixed with / (repository root).
// Review changes against the operation before replacing a fingerprint.
const android = '__platforms/android/'
const ti = '__app_modules/learning/school/services/ti86-app/'
const esp = '__platforms/esp32/targets/'
const fitness = '__app_modules/wellness/fitness/services/fitness-controller/'

export const deviceOperations = new Map([
  ['__platforms/chromium/terminal/main.mjs', {
    sha256: '066cdd08e12aefe7f714960e56c7a06b548702d1495822d5ff63d4613772e697',
    sites: [
      [1, 'import', 'electron', 'host', 'Electron built-in from the SHA-256 pinned Linux runtime'],
      [13, 'read', null, 'data', 'Operator-bound local bearer file read by the main process only'],
    ],
  }],
  ['__platforms/esp32/tools/config.mjs', {
    sha256: '1a439f699a924258f14f3e4f9a337a779da496efe92ef7efe15f3a3b7c872952',
    inputs: [
      ['/__platforms/esp32/targets/content-barcode-relay/firmware/tools/gen-config.mjs', '0a1b1bca0577c1f0db1781e457d94c7b5b1eed5dd042a980d505570b2b3812a4'],
      ['/__platforms/esp32/targets/eink-panel/firmware/tools/gen-config.mjs', '4c280a82bb3938d8831be7019701408b5cd7e08e4133b200271030ac70058722'],
      ['/__platforms/esp32/targets/ir-blaster/firmware/tools/gen-config.mjs', '4fe87526307b374ddca7bddc62e9976b275ef3f9bd56d4f4bc229b1a1a1a4b09'],
      ['/__platforms/esp32/targets/kitchen-relay/firmware/tools/gen-config.mjs', '26a793d8527b339f224b27dc039244e8aea2f208f5d4e8922f9e04ace5bb2d0c'],
      ['/__platforms/esp32/targets/obd-relay/firmware/tools/gen-config.mjs', '0d23d208004d58c0d42bc6309dd5093d331b0f610a8fbbf0caefeb21a028d764'],
      ['/__platforms/esp32/targets/omr-relay/firmware/tools/gen-config.mjs', 'c360ac771b7a985ad1f9090ca1b83dc4f91ebf378167f60f94fd1acb18c75234'],
      ['/__platforms/esp32/targets/pressure-mat-relay/firmware/tools/gen-config.mjs', 'f76a0aad2a39a6f07df69cf816f7f1f1d5fecc5d3909c1bd6014bd99cd77383c'],
      ['/__platforms/esp32/targets/rf-blaster/firmware/tools/gen-config.mjs', '16ad50aff81f4bd0f631e9794a02bb912e5e8c2fd3e160655501863359b6c980'],
      ['/__platforms/esp32/targets/rfid2-relay/firmware/tools/gen-config.mjs', '0a8720b505b62939589f2ca9f88893b23e3c2a29668005dd74ed2047b5932196'],
      ['/__platforms/esp32/targets/ticalc-relay/firmware/tools/gen-config.mjs', '76c7104dbcf726f5aafcec9d516b041397dea12a983f85ee9b8ad012037710c9'],
      ['../capabilities/NamedCodes.h', 'f9e0819da72d457fda905c9405b8e953de1b61493eb60a218b7f1997b54288f8'],
    ],
    sites: [
      [56, 'read', null, 'host', 'Copy checked public generator inputs into fresh staging'],
      [59, 'process', 'tools/gen-config.mjs', 'host', 'Public defaults without provisioning or inherited environment'],
      [60, 'read', null, 'host', 'Substitute NVS reads for synthetic credentials and bindings'],
      [91, 'read', null, 'host', 'Checked NVS code table implementation'],
    ],
  }],
  [esp + 'obd-relay/firmware/tools/flash.mjs', {
    sha256: '8cfd7ee6534ad7ffc86c84aa008c2350def14f4b8daf6ef7d29e4a575838e262',
    inputs: [
      ['gen-config.mjs', '0d23d208004d58c0d42bc6309dd5093d331b0f610a8fbbf0caefeb21a028d764'],
      '../platformio.ini',
    ],
    sites: [
      [44, 'process', null, 'host', 'Node config generator and PlatformIO upload'],
    ],
  }],
  [esp + 'obd-relay/tools/ota-when-online.mjs', {
    sha256: '0fe1dbc9baa79858c8af338c87eefc595bbccbb639d1e66d052c053e6fbfe537',
    inputs: [
      '../firmware/platformio.ini',
    ],
    sites: [
      [63, 'read', '../firmware/.pio/build/freematics-oneplus-b/firmware.bin', 'data', 'PlatformIO binary output'],
    ],
  }],
  [ti + 'ti86.cli.mjs', {
    sha256: '5832b1aefca2351c754c87612ac1df925a758aa911b9390ff4e61149bf7cb1b1',
    inputs: [
      ['tools/lib/ti86-mame.mjs', 'd4ab99035b7768388a1009ada55aa5629f382fed4e5c6971cd6b0c9f5c4f0057'],
      ['/tools/cli/ti86.cli.mjs', 'e471b7c7016cd956719d0d5d78f07fedf9662dccf0827a8adc11d4565b041012'],
    ],
    sites: [
      [92, 'read', null, 'data', 'TI transfer or ROM'],
      [138, 'process', null, 'host', 'MAME'],
      [351, 'read', null, 'data', 'TI transfer or ROM'],
      [371, 'process', null, 'host', 'Node self re-exec without --detach'],
      [418, 'read', null, 'data', 'TI transfer or ROM'],
      [438, 'process', null, 'host', 'graph-link transfer'],
      [452, 'read', null, 'data', 'TI transfer or ROM'],
      [463, 'read', null, 'data', 'TI transfer or ROM'],
      [470, 'process', null, 'host', 'graph-link transfer'],
    ],
  }],
  [ti + 'tools/adaptive-journey-doc.test.mjs', {
    sha256: '025145e92f4ec195a0326b91cfaf28bcff7ddcc1c52622cf36070a483472056a',
    inputs: [
      ['build-adaptive-journey-doc.mjs', '8caa02b3e87eedadc9c9c84b5962f0acf9cf358a637da44c6bf1272315fda901'],
    ],
    sites: [
      [59, 'read', null, 'data', 'generated HTML'],
    ],
  }],
  [ti + 'tools/audit-complete-readback.mjs', {
    sha256: 'e4dc981c86fc6e06c922208c6aa1a89c0ab7e7455cf4b04c316c1152e901d618',
    sites: [
      [17, 'read', null, 'data', 'TI transfer or ROM'],
      [21, 'read', null, 'data', 'TI transfer or ROM'],
    ],
  }],
  [ti + 'tools/build-adaptive-journey-fixture.mjs', {
    sha256: '06437e5fe108115770b7f9f44c194d379dc7d59acdc964d65f2f89a1d409c727',
    inputs: [
      ['build-complete-install.mjs', '9f24e09254d5e1a0f1cd75ae11b0002e044244ebe2c8fd0a1c4995879064123e'],
    ],
    sites: [
      [80, 'read', null, 'data', 'TI transfer or ROM'],
    ],
  }],
  [ti + 'tools/build-complete-install.mjs', {
    sha256: '9f24e09254d5e1a0f1cd75ae11b0002e044244ebe2c8fd0a1c4995879064123e',
    inputs: [
      ['build-schoolcalc-shell.mjs', 'fe6504b8ea0dc611d02733f6b0add1e9dcc304dc1d064857de8fb21f96d5f155'],
      ['build-standard-runtime.mjs', '9419338db1dbc72ef02d96d83cbcc61dee8b54df9aa1674c1b2e47c82ecb6bb5'],
      ['build-result-queue-runtime.mjs', '93e83eda7a04e0215e31a0f8161b6e498c435308e9908b45c788eaa872da1e33'],
      ['build-qr-runtime.mjs', '03eede9a01a93d37df07c9291cfe4792390910b185d4f605492e855b31f573cd'],
      ['build-sync-runtime.mjs', '5fd549b874e21e029c706aa0ef3bdaca39edb3ccd3c4e152fa4f7f13ee432e01'],
      ['build-schoolcalc-launcher.mjs', '72cfe80455efdd0c9673226276177b04946b56021fa02fa00e6efd92f6f900a7'],
      ['build-ti86a-provisioning.mjs', '83d497af484f66dd8172845be8d07a7f1b627d5320e6031daf601d4c02b43b95'],
    ],
    sites: [
      [28, 'process', null, 'host', 'Node builders'],
      [83, 'read', null, 'data', 'TI transfer or ROM'],
    ],
  }],
  [ti + 'tools/build-schoolcalc-client.mjs', {
    sha256: 'd96b5aed0cc640f2559970220353b25c6302c0c5746d9466dc40daabcedf17ac',
    inputs: [
      ['build-schoolcalc-shell.mjs', 'fe6504b8ea0dc611d02733f6b0add1e9dcc304dc1d064857de8fb21f96d5f155'],
      ['build-standard-runtime.mjs', '9419338db1dbc72ef02d96d83cbcc61dee8b54df9aa1674c1b2e47c82ecb6bb5'],
      ['build-qr-runtime.mjs', '03eede9a01a93d37df07c9291cfe4792390910b185d4f605492e855b31f573cd'],
      ['build-catalog-runtime.mjs', 'a14517ceb4107cac465a04ac21bc44da044b6d3fd5293a77e433d38f8d3c45f3'],
      ['build-request-runtime.mjs', 'b8fb5906bab47f5312b7047b4cc0edad74e18e56fb2781ca35a7d767478269e0'],
      ['build-result-queue-runtime.mjs', '93e83eda7a04e0215e31a0f8161b6e498c435308e9908b45c788eaa872da1e33'],
      ['build-sync-runtime.mjs', '5fd549b874e21e029c706aa0ef3bdaca39edb3ccd3c4e152fa4f7f13ee432e01'],
      ['build-native-runtime.mjs', '540baee73974523a11047a3086ed5725d5d4e54d3aace60ace4bddc60ce4c252'],
      ['build-profile-runtime.mjs', '17ee474b271ff2c036abc499f5d141184be3e8fef9c715ec0227830251800fa0'],
      ['build-tutor-runtime.mjs', '8c5450ae73fc12675ffc48e295ca5f758c7e9452bde797c194c57efb95bf1352'],
    ],
    sites: [
      [34, 'read', '../dist/SCHLCALC.86p', 'data', 'calculator build output'],
      [35, 'read', '../dist/SCLEARN.86p', 'data', 'calculator build output'],
      [36, 'read', '../dist/SCQR.86p', 'data', 'calculator build output'],
      [37, 'read', '../dist/SCCAT.86p', 'data', 'calculator build output'],
      [38, 'read', '../dist/SCREQ.86p', 'data', 'calculator build output'],
      [39, 'read', '../dist/SCQUEUE.86p', 'data', 'calculator build output'],
      [40, 'read', '../dist/SCSYNC.86p', 'data', 'calculator build output'],
      [41, 'read', '../dist/SCNATIVE.86p', 'data', 'calculator build output'],
      [42, 'read', '../dist/SCPROF.86p', 'data', 'calculator build output'],
      [43, 'read', '../dist/SCTUTOR.86p', 'data', 'calculator build output'],
      [88, 'process', null, 'host', 'Node builders'],
    ],
  }],
  [ti + 'tools/build-schoolcalc-launcher.test.mjs', {
    sha256: 'f70f49a55dddf721d08592e94e995de3aa2ea4bf48db91286c921c0b658e490d',
    inputs: [
      ['build-schoolcalc-launcher.mjs', '72cfe80455efdd0c9673226276177b04946b56021fa02fa00e6efd92f6f900a7'],
    ],
    sites: [
      [16, 'read', '../dist/ASCHL.86p', 'data', 'calculator build output'],
    ],
  }],
  [ti + 'tools/build-starter-install.mjs', {
    sha256: 'a1a1baf1f25a2d79393fa9c234da245e161f19c3c796af7c7cfbca33ad219f79',
    inputs: [
      ['build-catalog-packs.mjs', '076ea35a580c4dbb1e60bda5c52f651e833aeb23d295f8f555fb2ee6a05b82ac'],
    ],
    sites: [
      [24, 'read', '../dist/content-packs/manifest.json', 'data', 'calculator build output'],
    ],
  }],
  [ti + 'tools/build-state-capitals-install.mjs', {
    sha256: '30bbdc7265be024d2b2eaf1ff52d5562820718d3b9f6f75d61a4e0a0df76f8a7',
    inputs: [
      ['build-complete-install.mjs', '9f24e09254d5e1a0f1cd75ae11b0002e044244ebe2c8fd0a1c4995879064123e'],
    ],
    sites: [
      [117, 'read', null, 'data', 'TI transfer or ROM'],
    ],
  }],
  [ti + 'tools/input-contract.test.mjs', {
    sha256: '899930bda0dbda5ccb1bc53274da0f135f16a521df8dfb14d848e75d7e54778a',
    inputs: [
      '../src/schoolcalc.asm',
      '../src/ui-renderer-probe.asm',
      '../src/record-reader-probe.asm',
      ['build-device-info-probe.mjs', 'c26e42388d1c69d18742de337f184aa658118262e78b43328a024a45ab1b78d1'],
    ],
    sites: [
      [56, 'read', null, 'data', 'local assembly assertions'],
      [86, 'read', '../dist/SCINFO.86p', 'data', 'calculator build output'],
    ],
  }],
  [ti + 'tools/inspect-ti86-string.mjs', {
    sha256: '963ee06aeaeca4ed5935fcbdeb5383aad45917ae7d9d3a55b7a5ebddaeccf989',
    sites: [
      [14, 'read', null, 'data', 'TI transfer or ROM'],
    ],
  }],
  [ti + 'tools/lib/schoolcalc-design-system.test.mjs', {
    sha256: 'd48a1cb500b99e86c68deadd12c62f99325ca2b929c3ee3e3ed7e2bb0652d3b7',
    sites: [
      [60, 'read', null, 'data', 'GUI YAML'],
    ],
  }],
  [ti + 'tools/lib/ti86-mame-provisioning.test.mjs', {
    sha256: '2d31edbc01110bdaf63acf029ac7d8edb643b33e66758ac9f7ea943c2c9b8844',
    inputs: [
      ['../build-schoolcalc-shell.mjs', 'fe6504b8ea0dc611d02733f6b0add1e9dcc304dc1d064857de8fb21f96d5f155'],
      ['../build-ti86a-provisioning.mjs', '83d497af484f66dd8172845be8d07a7f1b627d5320e6031daf601d4c02b43b95'],
    ],
    sites: [
      [16, 'process', null, 'host', 'Node builders'],
      [22, 'read', null, 'data', 'TI transfer or ROM'],
      [23, 'read', null, 'data', 'TI transfer or ROM'],
      [24, 'read', null, 'data', 'TI transfer or ROM'],
    ],
  }],
  [ti + 'tools/lint-gui.mjs', {
    sha256: 'e0429de6ff3e22769c409d58e07ff28ccff3111d9bca77d6bf4147c777108234',
    sites: [
      [12, 'read', null, 'data', 'GUI YAML'],
    ],
  }],
  [ti + 'tools/record-reader-probe.test.mjs', {
    sha256: '73b76afcf7a39c6b9bd3ee77826120077061e62b26da111120a6d8aa9c94ef83',
    inputs: [
      ['build-record-reader-probe.mjs', '0b6d838d3c9315a06abdb3b9dc31bf8e65b5bad0652dfee1e3bc45a0bde369a0'],
    ],
    sites: [
      [22, 'read', '../dist/SCREAD.86p', 'data', 'calculator build output'],
    ],
  }],
  [ti + 'tools/runtime-adaptive-contract.test.mjs', {
    sha256: 'e43fbc1fde13771c10f6c9922063983c70255f4264ea73deea69ca11665b9e01',
    inputs: [
      ['build-standard-runtime.mjs', '9419338db1dbc72ef02d96d83cbcc61dee8b54df9aa1674c1b2e47c82ecb6bb5'],
    ],
    sites: [
      [20, 'read', '../dist/SCLEARN.86p', 'data', 'calculator build output'],
    ],
  }],
  [ti + 'tools/runtime-catalog-contract.test.mjs', {
    sha256: '183f3e1f905c025efce7b1d38ee7825b17f5e14f9c7144e3cb4d1f9bd0f4522b',
    inputs: [
      ['build-catalog-runtime.mjs', 'a14517ceb4107cac465a04ac21bc44da044b6d3fd5293a77e433d38f8d3c45f3'],
    ],
    sites: [
      [32, 'read', '../dist/SCCAT.86p', 'data', 'calculator build output'],
    ],
  }],
  [ti + 'tools/runtime-module.test.mjs', {
    sha256: '5e885dd52a42121c7338e5fba5287fb219d8516beeb678a9a3b4c16906f292aa',
    inputs: [
      ['build-standard-runtime.mjs', '9419338db1dbc72ef02d96d83cbcc61dee8b54df9aa1674c1b2e47c82ecb6bb5'],
      ['build-complete-install.mjs', '9f24e09254d5e1a0f1cd75ae11b0002e044244ebe2c8fd0a1c4995879064123e'],
      ['build-schoolcalc-client.mjs', 'd96b5aed0cc640f2559970220353b25c6302c0c5746d9466dc40daabcedf17ac'],
      ['build-profile-runtime.mjs', '17ee474b271ff2c036abc499f5d141184be3e8fef9c715ec0227830251800fa0'],
      ['build-native-runtime.mjs', '540baee73974523a11047a3086ed5725d5d4e54d3aace60ace4bddc60ce4c252'],
    ],
    sites: [
      [47, 'read', '../dist/SCLEARN.86p', 'data', 'calculator build output'],
      [158, 'read', '../dist/SCHLCALC.86p', 'data', 'calculator build output'],
      [159, 'read', '../dist/SCLEARN.86p', 'data', 'calculator build output'],
      [160, 'read', '../dist/SCQR.86p', 'data', 'calculator build output'],
      [161, 'read', '../dist/SCCAT.86p', 'data', 'calculator build output'],
      [162, 'read', '../dist/SCREQ.86p', 'data', 'calculator build output'],
      [163, 'read', '../dist/SCQUEUE.86p', 'data', 'calculator build output'],
      [164, 'read', '../dist/SCSYNC.86p', 'data', 'calculator build output'],
      [165, 'read', '../dist/SCNATIVE.86p', 'data', 'calculator build output'],
      [166, 'read', '../dist/SCPROF.86p', 'data', 'calculator build output'],
      [167, 'read', '../dist/SCTUTOR.86p', 'data', 'calculator build output'],
      [230, 'read', '../dist/schoolcalc-client-release.json', 'data', 'calculator build output'],
      [232, 'read', '../dist/SCHOOLCALC.86g', 'data', 'calculator build output'],
      [235, 'read', '../dist/SCTUTOR.86g', 'data', 'calculator build output'],
      [261, 'read', '../dist/SCPROF.86p', 'data', 'calculator build output'],
      [300, 'read', '../dist/SCSYNC.86p', 'data', 'calculator build output'],
      [319, 'read', '../dist/SCNATIVE.86p', 'data', 'calculator build output'],
      [356, 'read', '../dist/SCLEARN.86p', 'data', 'calculator build output'],
    ],
  }],
  [ti + 'tools/runtime-qr-contract.test.mjs', {
    sha256: '33a38c53afc30e90345efc5e3dbdae6ae0ce1104b801bda01a987aa7d9cc3f2d',
    inputs: [
      ['build-qr-runtime.mjs', '03eede9a01a93d37df07c9291cfe4792390910b185d4f605492e855b31f573cd'],
    ],
    sites: [
      [33, 'read', '../dist/SCQR.86p', 'data', 'calculator build output'],
    ],
  }],
  [ti + 'tools/runtime-request-contract.test.mjs', {
    sha256: '756d69d93005925c7658137334c258e9d978168a38931a33fef04469a7f032c3',
    inputs: [
      ['build-request-runtime.mjs', 'b8fb5906bab47f5312b7047b4cc0edad74e18e56fb2781ca35a7d767478269e0'],
    ],
    sites: [
      [33, 'read', '../dist/SCREQ.86p', 'data', 'calculator build output'],
    ],
  }],
  [ti + 'tools/runtime-result-queue-contract.test.mjs', {
    sha256: '5190834109c4bb1c25bfbbbc1c5b20cc23fdc48dec944d779c086e9622d68122',
    inputs: [
      ['build-result-queue-runtime.mjs', '93e83eda7a04e0215e31a0f8161b6e498c435308e9908b45c788eaa872da1e33'],
    ],
    sites: [
      [31, 'read', '../dist/SCQUEUE.86p', 'data', 'calculator build output'],
    ],
  }],
  [ti + 'tools/runtime-sync-contract.test.mjs', {
    sha256: '61e5dd4d0fa5b3e948b7ad85a313e308e74885012b45103b17b25fcb2d2eac29',
    inputs: [
      ['build-sync-runtime.mjs', '5fd549b874e21e029c706aa0ef3bdaca39edb3ccd3c4e152fa4f7f13ee432e01'],
    ],
    sites: [
      [27, 'read', '../dist/SCSYNC.86p', 'data', 'calculator build output'],
    ],
  }],
  [ti + 'tools/runtime-tutor-contract.test.mjs', {
    sha256: '1f07682e40dfbeea5337a50ed8addf057c78f327da437992f3ea90c4e0eee79b',
    inputs: [
      ['build-tutor-runtime.mjs', '8c5450ae73fc12675ffc48e295ca5f758c7e9452bde797c194c57efb95bf1352'],
    ],
    sites: [
      [25, 'read', '../dist/SCTUTOR.86p', 'data', 'calculator build output'],
    ],
  }],
  [ti + 'tools/schoolcalc-shell.test.mjs', {
    sha256: '7304b390231da8a5e44189e13646b4a21a712e69367ebe411e06f9b5b16b8c21',
    inputs: [
      ['build-schoolcalc-shell.mjs', 'fe6504b8ea0dc611d02733f6b0add1e9dcc304dc1d064857de8fb21f96d5f155'],
    ],
    sites: [
      [27, 'read', '../dist/SCHLCALC.86p', 'data', 'calculator build output'],
    ],
  }],
  [ti + 'tools/ti86-mame-input-gate.mjs', {
    sha256: '04fc1bc6d0d39f6e8e57b3065f912eb86cdcf88806baebc47f8510d85ea2c028',
    inputs: [
      ['lib/ti86-mame.mjs', 'd4ab99035b7768388a1009ada55aa5629f382fed4e5c6971cd6b0c9f5c4f0057'],
    ],
    sites: [
      [28, 'read', null, 'data', 'TI transfer or ROM'],
      [30, 'read', null, 'data', 'TI transfer or ROM'],
      [105, 'process', null, 'host', 'MAME'],
      [135, 'process', null, 'host', 'MAME'],
    ],
  }],
  [ti + 'tools/ti86-mame-scenario-harness.mjs', {
    sha256: '789a995966964828fdf3428442973009feb8b6f2cdd9f2f7627a8f6d607df457',
    inputs: [
      ['lib/ti86-mame.mjs', 'd4ab99035b7768388a1009ada55aa5629f382fed4e5c6971cd6b0c9f5c4f0057'],
      ['lib/ti86-mame-scenario.mjs', 'b1d0ac329f1eeb68f37c571fdda201eb0645d98c517fb1812c3422e308acc81e'],
    ],
    sites: [
      [31, 'read', null, 'data', 'TI transfer or ROM'],
      [122, 'process', null, 'host', 'MAME'],
      [250, 'read', null, 'data', 'TI transfer or ROM'],
      [275, 'process', null, 'host', 'graph-link transfer'],
    ],
  }],
  [ti + 'tools/ui-renderer-probe.test.mjs', {
    sha256: '912184e41b17aae6bcb26cc2b18fb556ff31f757b93e289fae09dc6497b7248b',
    inputs: [
      ['build-ui-renderer-probe.mjs', '2e2eb26d1b39a7d93d51928d9bd25ae881de407e284c02e2914a12f3ea8e3bc4'],
    ],
    sites: [
      [21, 'read', '../dist/SCUIPRB.86p', 'data', 'calculator build output'],
    ],
  }],
  [esp + 'ticalc-relay/tools/build-ti86-graph-link.sh', {
    requiresPath: '__platforms/esp32/targets/ticalc-relay/tools/build-ti86-graph-link.sh',
    sha256: '2f89eec5b02b99a3694fbf1a5c763f2c9799d18025cfdbbe475ae1cc2a5df72a',
    inputs: [['/__app_modules/learning/school/services/ti86-app/tools/native/ti86-graph-link.c', '57ff55634f32e75f0dc127841304ea0dbf3bd340fd37079ad717a9374180bf9c']],
    sites: [
      [16, 'path', 'relay_dir/../../../../__app_modules/learning/school/services/ti86-app/tools/native/ti86-graph-link.c', 'host', 'Graph Link C source'],
    ],
  }],
  [esp + 'ticalc-relay/firmware/tools/gen-config.test.mjs', {
    sha256: '8c0a7e16bfda1a295066eede436f21f49cb5dd730fcc498b96166487385b8a36',
    inputs: [
      ['gen-config.mjs', '76c7104dbcf726f5aafcec9d516b041397dea12a983f85ee9b8ad012037710c9'],
    ],
    sites: [
      [49, 'read', null, 'data', 'ROM or transfer fixture'],
    ],
  }],
  [esp + 'ticalc-relay/firmware/tools/test-mame-wire-relay.mjs', {
    sha256: '821a6aaa6d11ab15d8075c75c16046e6cb2f67511d94e04971e05faa590afbdb',
    inputs: [
      ['/__app_modules/learning/school/services/ti86-app/tools/relay-harness.mjs', '5617ee48682cfcf860e9117bcac49e8d0f1c3a17ef820239fdffec7b24aca50b'],
      ['/__app_modules/learning/school/services/ti86-app/tools/lib/ti86-mame.mjs', 'd4ab99035b7768388a1009ada55aa5629f382fed4e5c6971cd6b0c9f5c4f0057'],
      ['/__app_modules/learning/school/esp32/ticalc/test/mame/HostArduinoShim.cpp', 'f549f0189b898cea2074af3bb49e4a907e519c05c2672c3dccae8d8adfc212d3'],
      ['/__app_modules/learning/school/esp32/ticalc/test/mame/MameBitSocketBridge.cpp', '450bcfef8eac51a73a80b5d3ee4543b2a97325ec761cb9f0eec17e57c1e6e72b'],
      ['/__app_modules/learning/school/esp32/ticalc/test/mame/virtual_relay_main.cpp', '40af356d92533a17f824e91581c99ec5e21240ba4547d9dc0c3e5005792d2089'],
      ['../src/TiLinkWire.cpp', '02d69cd4f8c28f9d8f56dae9ecba02374cad49ad0295b74505702ca70f89d1c1'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcWire.cpp', 'c73ad3786ff11fdbcbd5114d66e222f103378ef82ff2a8d285c7b1f0d4ccfa45'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcForegroundWire.cpp', 'a1f90a4495d7a10e782cbab3b91623303757b12922d0f1e9413bff31abfb229c'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcForegroundSession.cpp', 'eb3b6d7549b9fc51bd0d6d8c0dabe19becd580cbcfe69d13bdf361f1e787fde2'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcRelaySession.cpp', '5ee485cf0eb08770fe346d2688ec45336306c2707106282e938c345ac62c7c7e'],
      ['../src/TiLinkTransport.cpp', '4bbdc5d1a9344db11aec7005b5e0d542a09879489981dd0554416a0fe583a818'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcTiLinkAdapters.cpp', 'c7aa7e949bd229b032e6cfa58e692b0ce9f7c91fcf02fd0e5dc8a6b740be376e'],
    ],
    sites: [
      [20, 'path', '__app_modules/learning/school/esp32/ticalc', 'host', 'indexed compiler and harness inputs'],
      [320, 'path', '__app_modules/learning/school/services/ti86-app', 'host', 'indexed compiler and harness inputs'],
      [30, 'read', null, 'data', 'ROM or transfer fixture'],
      [49, 'process', null, 'host', 'MAME'],
      [65, 'process', null, 'host', 'compiled relay'],
      [120, 'read', null, 'data', 'ROM or transfer fixture'],
      [140, 'process', null, 'host', 'C++ compiler'],
      [166, 'process', null, 'host', 'MAME'],
      [285, 'process', null, 'host', 'socat PTY'],
      [302, 'process', null, 'host', 'graph-link'],
      [378, 'read', null, 'data', 'generated key/value report'],
    ],
  }],
  [esp + 'ticalc-relay/firmware/tools/test-native.mjs', {
    sha256: 'd41ed7bd474e8da172df1054176017a72ddc3fbffd7ce6666ec011dfc7c5b760',
    inputs: [
      ['../src/SchoolCalcBase64.cpp', '2873a15f65fe6f79717814ce292b44bad4d55f01e351e91ad0d73c1db5c3581b'],
      ['../src/TiLinkWire.cpp', '02d69cd4f8c28f9d8f56dae9ecba02374cad49ad0295b74505702ca70f89d1c1'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcWire.cpp', 'c73ad3786ff11fdbcbd5114d66e222f103378ef82ff2a8d285c7b1f0d4ccfa45'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcForegroundWire.cpp', 'a1f90a4495d7a10e782cbab3b91623303757b12922d0f1e9413bff31abfb229c'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcForegroundSession.cpp', 'eb3b6d7549b9fc51bd0d6d8c0dabe19becd580cbcfe69d13bdf361f1e787fde2'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcInput.cpp', 'f7054bc08a026ca49f6838611a532256c239a7e6ffe7a5ffc78b7474cfc68a66'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcDiagnostics.cpp', '2bb54ad55303151d1939e181962d8c9b51242ef02e66965819604545c7e924b5'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcTransportAwareness.cpp', '14b1c6b12b134df1dafa3e97ec23f238cea65d63ca1622f3afbd65f5756140ee'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcRelaySession.cpp', '5ee485cf0eb08770fe346d2688ec45336306c2707106282e938c345ac62c7c7e'],
      ['/__app_modules/learning/school/esp32/ticalc/test/native/test_schoolcalc_wire.cpp', '14587d37ed24aef940bd13cc416de40c943bd2c26e7b00ee5a5946200f8cfebe'],
      ['/__app_modules/learning/school/esp32/ticalc/test/native/test_schoolcalc_foreground_wire.cpp', '235807281f3f3b337ce51a977a83e1da8325f41beb0d0acf195aba86aa790a3b'],
      ['/__app_modules/learning/school/esp32/ticalc/test/native/test_schoolcalc_foreground_session.cpp', 'ae9415c3cbf769a28cdee614924449009a2fed74a5094bb75d1dd490115df927'],
      ['/__app_modules/learning/school/esp32/ticalc/test/native/test_schoolcalc_input.cpp', '97b129b053c49a8cdc48a1fe3c25bef36bb268468f0a0d8781fe60f697511862'],
      ['/__app_modules/learning/school/esp32/ticalc/test/native/test_schoolcalc_diagnostics.cpp', 'd83718c5149589b5384a47d2e6a0c74ffd61b55da60ff6f80ec33e2c2a43570e'],
      ['/__app_modules/learning/school/esp32/ticalc/test/native/test_schoolcalc_transport_awareness.cpp', '0d1d74ee748edf3185b0a98282dbc7966280df10cd95c22d68833a956d130a00'],
      ['/__app_modules/learning/school/esp32/ticalc/test/native/test_schoolcalc_relay_session.cpp', '1d9f94a2f94ce80664df5e4b4648bf5367d2f68a773efa5ea646fe4358a85aa0'],
      ['gen-config.test.mjs', '8c0a7e16bfda1a295066eede436f21f49cb5dd730fcc498b96166487385b8a36'],
      '/package.json',
      ['/tests/_infrastructure/config/vitest.config.mjs', '7d27db284c1b03bcb037e6bdbf59e79c7018b8761cdc4890ec8206487eedfacf'],
    ],
    sites: [
      [8, 'path', '__app_modules/learning/school/esp32/ticalc', 'host', 'indexed compiler and harness inputs'],
      [10, 'process', null, 'host', 'C++ compiler'],
      [32, 'process', null, 'host', 'compiled native tests'],
      [34, 'process', 'npm', 'host', 'npm test:file'],
    ],
  }],
  [esp + 'ticalc-relay/firmware/tools/test-tilem-wire-relay.mjs', {
    sha256: '19f4d60ee46f8940dc916ad931b15b06f6082c53e942a2c6626da517a3d33332',
    inputs: [
      ['/__app_modules/learning/school/services/ti86-app/tools/relay-harness.mjs', '5617ee48682cfcf860e9117bcac49e8d0f1c3a17ef820239fdffec7b24aca50b'],
      ['/__app_modules/learning/school/services/ti86-app/tools/lib/ti86-mame.mjs', 'd4ab99035b7768388a1009ada55aa5629f382fed4e5c6971cd6b0c9f5c4f0057'],
      ['/__app_modules/learning/school/esp32/ticalc/test/tilem/TilemSupport.cpp', '3406ae6ecf5d97781519f851eec33b9494f5a37e25f8a08be902ccc1e13bf50c'],
      ['/__app_modules/learning/school/esp32/ticalc/test/tilem/TilemHostArduinoShim.cpp', 'f16e9660572c9b2516208ba7b262aa4d56aeb46df985f681091a8e7e58bc67da'],
      ['/__app_modules/learning/school/esp32/ticalc/test/tilem/TilemBlackLinkBridge.cpp', 'c86c40903853d842803ad0c591ac16b842183f240541c0fd1a3a98c2c5bd74e9'],
      ['/__app_modules/learning/school/esp32/ticalc/test/tilem/tilem_virtual_relay_main.cpp', '0dcef93acc81aa884efbb76c8a8e9542e4707bd54c8cc54c5b0986ddd1ca3e14'],
      ['../src/TiLinkWire.cpp', '02d69cd4f8c28f9d8f56dae9ecba02374cad49ad0295b74505702ca70f89d1c1'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcWire.cpp', 'c73ad3786ff11fdbcbd5114d66e222f103378ef82ff2a8d285c7b1f0d4ccfa45'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcForegroundWire.cpp', 'a1f90a4495d7a10e782cbab3b91623303757b12922d0f1e9413bff31abfb229c'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcForegroundSession.cpp', 'eb3b6d7549b9fc51bd0d6d8c0dabe19becd580cbcfe69d13bdf361f1e787fde2'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcRelaySession.cpp', '5ee485cf0eb08770fe346d2688ec45336306c2707106282e938c345ac62c7c7e'],
      ['../src/TiLinkTransport.cpp', '4bbdc5d1a9344db11aec7005b5e0d542a09879489981dd0554416a0fe583a818'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcTiLinkAdapters.cpp', 'c7aa7e949bd229b032e6cfa58e692b0ce9f7c91fcf02fd0e5dc8a6b740be376e'],
    ],
    sites: [
      [46, 'path', '__app_modules/learning/school/esp32/ticalc', 'host', 'indexed compiler and harness inputs'],
      [48, 'path', '__app_modules/learning/school/services/ti86-app', 'host', 'indexed compiler and harness inputs'],
      [70, 'read', null, 'data', 'ROM or transfer fixture'],
      [73, 'read', null, 'data', 'ROM or transfer fixture'],
      [179, 'read', null, 'data', 'ROM or transfer fixture'],
      [204, 'process', null, 'host', 'MAME'],
      [361, 'read', null, 'data', 'ROM or transfer fixture'],
      [374, 'read', null, 'data', 'ROM or transfer fixture'],
      [572, 'process', null, 'host', 'C++ compiler'],
      [616, 'process', null, 'host', 'TilEm C compiler'],
      [625, 'process', null, 'host', 'TilEm archiver'],
      [632, 'process', null, 'host', 'compiled simulator'],
      [666, 'process', null, 'host', 'graph-link'],
      [734, 'read', null, 'data', 'generated key/value report'],
    ],
  }],
  [esp + 'ticalc-relay/firmware/tools/test-virtual-relay.mjs', {
    sha256: '81ffc493d0827b25f45c57acbf38cb5f1037a8c5f2145c821c91c7ff7059b03d',
    inputs: [
      ['/__app_modules/learning/school/esp32/ticalc/test/virtual/virtual_relay_main.cpp', '9ba1f9306a832c8bc1de3ac7bf45cf1f8a98206b71ac9e551824abd1bff3eb31'],
      ['../src/TiLinkWire.cpp', '02d69cd4f8c28f9d8f56dae9ecba02374cad49ad0295b74505702ca70f89d1c1'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcWire.cpp', 'c73ad3786ff11fdbcbd5114d66e222f103378ef82ff2a8d285c7b1f0d4ccfa45'],
      ['/__app_modules/learning/school/esp32/ticalc/SchoolCalcRelaySession.cpp', '5ee485cf0eb08770fe346d2688ec45336306c2707106282e938c345ac62c7c7e'],
    ],
    sites: [
      [17, 'path', '__app_modules/learning/school/esp32/ticalc', 'host', 'indexed compiler and harness inputs'],
      [25, 'process', null, 'host', 'compiled virtual relay'],
      [29, 'read', null, 'data', 'generated key/value report'],
      [65, 'process', null, 'host', 'C++ compiler'],
    ],
  }],
  [fitness + 'simulation-jumprope.mjs', {
    sha256: 'c592c22b9377d726ab09e59b5ca185f61477ad83b20868cacadecafa1a4a7a90',
    sites: [
      [25, 'read', null, 'data', 'dotenv'],
    ],
  }],
  [fitness + 'src/ble.mjs', {
    sha256: '3d9d4d76dc5a701420032a27f120a29154c3c2ddb8e9c43b2b92cc0801875fbf',
    sites: [
      [803, 'process', null, 'host', 'inline Python BLE monitor'],
    ],
  }],
  [fitness + 'src/btInventory.mjs', {
    sha256: '688bed034020ae35d8e10be3bbb715b9398073e8bdcc180f85176da9ea245aac',
    sites: [
      [148, 'read', '/proc/bus/input/devices', 'data', 'Linux input inventory'],
    ],
  }],
  [fitness + 'src/remote-input/adapters/helperProcess.mjs', {
    sha256: 'b0780af3657f6bf17f3f8d079420890c6c8878d87b6c8f1a777989abfab6a7af',
    inputs: [
      ['remote_keys_helper.py', '2590d66c4e6d9482a7b78708c7a38d9adc12c81c081e379c3fbcaa0dd29a2eb6'],
    ],
    sites: [
      [32, 'process', null, 'host', 'Python remote keys helper'],
    ],
  }],
  [fitness + 'src/server.mjs', {
    sha256: '9fc17c5ff62695663599142b8ad4d92bfdd7840609f823c1cca7c5af2c328794',
    inputs: [
      ['fingerprint_helper.py', '53013d6c0ccf659a05ae40748f4b2833f1b6e9e73a8b651998682b6411b8080c'],
    ],
    sites: [
      [59, 'process', null, 'host', 'Python fingerprint helper'],
      [379, 'read', null, 'data', 'operator signing key'],
    ],
  }],
  [fitness + 'test/bleGattRecovery.test.mjs', {
    sha256: '5a3de331a797e956528f0861bfee7f05b1c0a9e0be39518a2bab4a28563de1c0',
    inputs: [
      ['../src/ble.mjs', '3d9d4d76dc5a701420032a27f120a29154c3c2ddb8e9c43b2b92cc0801875fbf'],
    ],
    sites: [
      [43, 'process', null, 'host', 'inline Python test'],
    ],
  }],
  [fitness + 'test/bleMonitorSupervision.test.mjs', {
    sha256: '0ea351c3beb6756d6069ddfcff6b78d5fa17223b71b04686f6372b07c1b7e416',
    inputs: [
      ['../src/ble.mjs', '3d9d4d76dc5a701420032a27f120a29154c3c2ddb8e9c43b2b92cc0801875fbf'],
    ],
    sites: [
      [57, 'process', null, 'host', 'inline Python test'],
      [129, 'process', null, 'host', 'inline Python test'],
      [145, 'process', null, 'host', 'inline Python test'],
    ],
  }],
  [fitness + 'test/punchingBall.test.mjs', {
    sha256: 'e202a1805a492a75072cc782704ed0e43a064fe8c31730d3da040071a4aabbd0',
    inputs: [
      ['../src/ble.mjs', '3d9d4d76dc5a701420032a27f120a29154c3c2ddb8e9c43b2b92cc0801875fbf'],
    ],
    sites: [
      [240, 'process', null, 'host', 'inline Python test'],
      [257, 'process', null, 'host', 'inline Python test'],
    ],
  }],
  [fitness + 'test/renpho-jumprope.mjs', {
    sha256: 'bbe538ee93b442ace4d7dbcf45edd04bc52e5a5e4cd60c79fcbc319e3da5d38a',
    sites: [
      [239, 'process', null, 'host', 'inline Python test'],
    ],
  }],
  [esp + 'content-barcode-relay/firmware/tools/flash.mjs', {
    sha256: '663f7b4bd4c907f1a0f523655b93aef5053cd23b735dd858abd97805fb53d22c',
    inputs: [
      ['gen-config.mjs', '0a1b1bca0577c1f0db1781e457d94c7b5b1eed5dd042a980d505570b2b3812a4'],
      '../platformio.ini',
    ],
    sites: [
      [49, 'process', null, 'host', 'Node config generator and PlatformIO upload'],
    ],
  }],
  [esp + 'content-barcode-relay/firmware/tools/gen-config.mjs', {
    sha256: '0a1b1bca0577c1f0db1781e457d94c7b5b1eed5dd042a980d505570b2b3812a4',
    sites: [
      [25, 'read', null, 'data', 'operator configuration or generated header'],
    ],
  }],
  ['__capabilities/quick-input/android/quick-input/shell/build.gradle', {
    sha256: 'f3623414e3b6aa9956ccec9550c48323c3f4497a1bf77fc8246813efb449e6c4',
    sites: [
      [14, 'read', null, 'data', 'nested Gradle input declaration'],
    ],
  }],
  ['__capabilities/screen-host/android/webview-host/payload/src/test/resources/piano-navigation.cjs', {
    sha256: '8df7e479529b7faad59e7e659b63268e7762d481f19ef1126ed1c44b1edc241c',
    inputs: [
      ['../java/dev/daysidestation/dayside/cap/webviewhost/BridgeScriptTest.java', '3029a49ee9c6714aff1e7b8bb1e1465223eabe7c07093b4c4f8e7b695de51e35'],
      ['../../main/java/dev/daysidestation/dayside/cap/webviewhost/BridgeScript.java', '0700095a264d64d417936765ab3826caed32508e99c54d95d47cef85c6f4c4cc'],
    ],
    sites: [
      [4, 'read', null, 'host', 'BridgeScript stdin fixture'],
    ],
  }],
  ['__capabilities/screen-host/android/webview-host/payload/src/test/resources/portal-input.cjs', {
    sha256: '9be5234e033e76c618b9141be2c30ada81c75ac20fe2279297296d2930db8848',
    inputs: [
      ['../java/dev/daysidestation/dayside/cap/webviewhost/BridgeScriptTest.java', '3029a49ee9c6714aff1e7b8bb1e1465223eabe7c07093b4c4f8e7b695de51e35'],
      ['../../main/java/dev/daysidestation/dayside/cap/webviewhost/BridgeScript.java', '0700095a264d64d417936765ab3826caed32508e99c54d95d47cef85c6f4c4cc'],
    ],
    sites: [
      [2, 'read', null, 'host', 'BridgeScript stdin fixture'],
    ],
  }],
  [android + 'cli/acceptance.test.mjs', {
    sha256: '9af509bc70b42e4b30ac0e1a10d2d825ebc7e3a0236810b516ef1a9cf9f62bd6',
    inputs: [
      ['/tools/cli/androidOperator.mjs', '85c0f052973ecae104a6e6ff89afc62931f778144a37ded44c7b8d28f121bd55'],
      ['/tools/cli/dayside-acceptance.cli.mjs', '34329e0a2318b05469f78d97091787e74472736c0fd09b29c3bfc9ebc8e37a16'],
      ['/tools/cli/dayside-device.cli.mjs', '4268cc9b4309c35cd75e003193b73be1e17b2494189dffdc66e80d255f9365b5'],
    ],
    sites: [
      [730, 'process', null, 'host', 'Node CLI token fixture'],
      [808, 'read', null, 'data', 'local Java route assertions'],
      [818, 'read', null, 'data', 'local Java route assertions'],
      [831, 'read', null, 'data', 'local Java route assertions'],
    ],
  }],
  [android + 'cli/dayside-device.mjs', {
    sha256: '49c3e049bdf076a4ac0b99c38e50c3b9b4fb06014e60a0a7437db5d338526b79',
    sites: [
      [292, 'read', null, 'data', 'operator PSK'],
      [356, 'read', null, 'host', 'operator CLI input including remote debug JS'],
      [420, 'read', null, 'host', 'operator CLI input including remote debug JS'],
    ],
  }],
  [android + 'cli/trust.mjs', {
    sha256: '168c4847b1e6e9cf4776f9dc6bcdf330a4ca574c76813c8534080030e55d35e0',
    sites: [
      [19, 'read', null, 'data', 'pair metadata'],
    ],
  }],
  [android + 'cli/usb-key.mjs', {
    sha256: 'ce3577da2cd91a6549bef90857e4d0ab149224c419ae99b7c50618fa64ce484c',
    sites: [
      [152, 'read', null, 'data', 'operator signing key'],
    ],
  }],
  [android + 'gradle/payload-dex.gradle', {
    sha256: 'e4bbb14e6d52a01778871e5bcf41e53108b52f48111bd2790974474707e190c2',
    sites: [
      [17, 'read', null, 'host', 'SDK locator'],
    ],
  }],
  [android + 'shell/build.gradle', {
    sha256: '75d103da4f129d5cd59cdb83668bc60d3e7a75631d3502a22c24bfe0b1df8ba7',
    sites: [
      [271, 'read', null, 'data', 'Merged manifest input for signed payload declarations'],
      [273, 'read', null, 'data', 'Detached payload proof output'],
    ],
  }],
  [android + 'settings.gradle', {
    requiresPath: '__platforms/android/settings.gradle',
    sha256: 'de4fb95be34a9a407d7cab76198e507ae62a40ab2e99aaffd1d4756ec599cd61',
    sites: [
      [30, 'read', null, 'data', 'Android registration validation'],
      [34, 'read', null, 'data', 'composed registration output directory'],
    ],
  }],
  [android + 'tools/phone-list.test.mjs', {
    sha256: 'bd3ea6fc782555d74806826819a9a1cd8e66806873e70e4f566a68bb32e090fb',
    inputs: [
      ['/__capabilities/widgets/android/widgets/shell/src/main/java/dev/daysidestation/dayside/cap/widgets/shell/PhoneHomeActivity.java', 'c598f22b5c84d639e8894309b8e2ab287dcc09f46c184b7d6dd9b5055667399b'],
      ['/__capabilities/widgets/android/widgets/shell/src/main/java/dev/daysidestation/dayside/cap/widgets/shell/ButtonWidgetProvider.java', 'a2bbf2bca7b88112dc351bee214dbb0f9ce1e0cd297f4bde0fd037ff80c35951'],
      ['/__capabilities/one-tap-actions/android/one-tap-actions/payload/src/main/java/dev/daysidestation/dayside/cap/onetap/AndroidSurfaces.java', '1d6b56763dae1bffbd18aeac5a3d6cf06f7540e50c9d25a76c54c685c9fca12e'],
      ['/__capabilities/one-tap-actions/android/one-tap-actions/payload/src/main/java/dev/daysidestation/dayside/cap/onetap/SurfacePlan.java', '7cda4e4a04466673ada0dca3341c6ea58c61c9288958ac1f893c02a407928571'],
    ],
    sites: [
      [315, 'read', null, 'data', 'local Java assertions'],
    ],
  }],
  [android + 'tools/port.sh', {
    requiresPath: '__platforms/android/tools/port.sh',
    sha256: 'ee8b3f17ca74ed831e14be40c190b1291f6fe7b7252fbd3127966c9013b5dcbb',
    inputs: [
      'port-map.tsv',
    ],
    sites: [
      [19, 'path', 'root/__platforms/android/tools/port-map.tsv', 'host', 'append port ledger'],
    ],
  }],
  [android + 'tools/private-from-infisical.test.mjs', {
    sha256: '0a6dcd0e8c09deb5954a33d9624776da3c0ef4a4c1279abec4c4d745803a37ea',
    sites: [
      [85, 'read', null, 'data', 'temporary keystore fixture'],
      [94, 'read', null, 'data', 'temporary keystore fixture'],
      [117, 'read', null, 'data', 'temporary keystore fixture'],
      [118, 'read', null, 'data', 'temporary keystore fixture'],
    ],
  }],
  [android + 'tools/test-release-contracts.sh', {
    requiresPath: '__platforms/android/tools/test-release-contracts.sh',
    sha256: '0070e30d33c3c805e0b3b8e8b59a39e9bb82125231754069493b722a51b27744',
    inputs: [
      '../gradlew',
      ['roadmap-capabilities.test.mjs', 'dda620a1642fbe04bfc4a8859ebf24dd96fae83e9e5cf811770c9dbad04cc871'],
      ['/tests/_infrastructure/config/vitest.config.mjs', '7d27db284c1b03bcb037e6bdbf59e79c7018b8761cdc4890ec8206487eedfacf'],
      ['/__backend/src/1_adapters/devices/OrderedLockdownWire.test.mjs', '1317c5717af5e93de9400dc6daa55140e7f66270af0e53ac75e517a863d10456'],
      ['/__app_modules/learning/piano/browser/PianoKiosk/usePianoBridgeNotes.test.js', 'b97a6fa30ef5ce69e1f496466fd11555b2253d9c3c0200e9848811261b4d3e7d'],
      ['/__app_modules/personal/weekly-review/browser/hooks/useAudioRecorder.test.js', '4f29f0e09af17bfa53f0d9399f6c3394257199e53c80ecb543af191cf5cfaca8'],
    ],
    sites: [
      [12, 'path', '__backend/src/1_adapters/devices/OrderedLockdownWire.test.mjs', 'host', 'Vitest release contracts'],
      [13, 'path', '__app_modules/learning/piano/browser/PianoKiosk/usePianoBridgeNotes.test.js', 'host', 'Vitest release contracts'],
      [14, 'path', '__app_modules/personal/weekly-review/browser/hooks/useAudioRecorder.test.js', 'host', 'Vitest release contracts'],
    ],
  }],
  [android + 'tools/verify-build.mjs', {
    sha256: '5dd968e5fc5b024f08ddfc4ab79f2748652206a92031912423663c5ffb62455c',
    inputs: [
      ['verify-lib.mjs', '3fa1e10f7de872658f70c51c2f36b21464dbbd27d01178db4e5fce2b71a6b6a5'],
    ],
    sites: [
      [67, 'process', null, 'host', 'SDK aapt2 badging'],
      [104, 'process', null, 'host', 'SDK aapt2 xmltree'],
      [113, 'read', null, 'data', 'Gradle namespace'],
      [116, 'read', null, 'data', 'manifest components'],
      [194, 'read', null, 'data', 'payload checksum'],
      [218, 'process', null, 'host', 'SDK apksigner'],
    ],
  }],
  ['__capabilities/content-catalog/services/dayside-browser/test/container.test.mjs', {
    requiresPath: '__capabilities/content-catalog/services/dayside-browser/test/container.test.mjs',
    sha256: '14d6c4b1ee7a6e11f545c49c542f0580a671ae8a6d4ea215915e3bad2067b78a',
    inputs: [
      '../docker-compose.yaml',
      '/tools/docker/dayside-browser.compose.yaml',
    ],
    sites: [
      [11, 'process', 'docker', 'host', 'Docker Compose config'],
      [32, 'process', 'docker', 'host', 'Docker Compose config'],
    ],
  }],
  ['__app_modules/household/documents/services/document-processor/src/processor.mjs', {
    sha256: '2e00d8892ed324d82112a702b9943a94f76a62236269f9da91f46a20370b1e57',
    sites: [
      [53, 'read', null, 'data', 'rendered document pages'],
    ],
  }],
  [android + 'tools/game-tablet/retroarch/overrides.mjs', {
    sha256: 'f325c45d33426cbb28b5fbd0ec236d54434e992180a3fee1435a5664bd592a39',
    inputs: [
      'presets/crt.glslp',
      'presets/gameboy.glslp',
    ],
    sites: [
      [37, 'read', './systems.yml', 'data', 'RetroArch operator config and shader presets'],
      [40, 'read', null, 'data', 'RetroArch operator config and shader presets'],
      [42, 'read', null, 'data', 'RetroArch operator config and shader presets'],
      [45, 'read', null, 'data', 'RetroArch operator config and shader presets'],
    ],
  }],
  [esp + 'ir-blaster/firmware/tools/flash.mjs', {
    sha256: '3efdfca523fb55f8a1314ef14ff1b4b4e74cc530acb22226504489473d35c037',
    inputs: [
      ['gen-config.mjs', '4fe87526307b374ddca7bddc62e9976b275ef3f9bd56d4f4bc229b1a1a1a4b09'],
      '../platformio.ini',
    ],
    sites: [
      [36, 'process', null, 'host', 'Node config generator and PlatformIO upload'],
      [43, 'read', null, 'data', 'operator configuration or generated header'],
    ],
  }],
  [esp + 'kitchen-relay/firmware/tools/flash.mjs', {
    sha256: '32316f972a9e86c7df0aadecff1d12624cdf978481c511993597d570f425eb2c',
    inputs: [
      ['gen-config.mjs', '26a793d8527b339f224b27dc039244e8aea2f208f5d4e8922f9e04ace5bb2d0c'],
      '../platformio.ini',
    ],
    sites: [
      [43, 'read', null, 'data', 'operator configuration or generated header'],
      [61, 'process', null, 'host', 'Node config generator and PlatformIO upload'],
    ],
  }],
  [esp + 'kitchen-relay/tools/gen-ds2278-reference.py', {
    sha256: '7f7c299d0acf769a19a611e079ec1f6752e3ff641f43a09d8e7575e7252c1450',
    sites: [
      [276, 'path', '__platforms/esp32/targets/kitchen-relay', 'host', 'printed label'],
    ],
  }],
  [esp + 'omr-relay/firmware/tools/flash.mjs', {
    sha256: '27bb458a6ffc96998fb2d385a1ffcb1b9b10526ac0468d978268edac8a9d3a96',
    inputs: [
      ['gen-config.mjs', 'c360ac771b7a985ad1f9090ca1b83dc4f91ebf378167f60f94fd1acb18c75234'],
      '../platformio.ini',
    ],
    sites: [
      [49, 'process', null, 'host', 'Node config generator and PlatformIO upload'],
    ],
  }],
  [esp + 'pressure-mat-relay/firmware/tools/enable-ota.mjs', {
    sha256: '34c6ae5ec5ef06eaba23ab7c7ec16e3602d9bdece5ba006c86ef417802699c5c',
    sites: [
      [15, 'read', null, 'data', 'operator configuration or generated header'],
    ],
  }],
  [esp + 'pressure-mat-relay/firmware/tools/flash.mjs', {
    sha256: '17452a17451ea020a491d806b76fd7949e672c5bb9049db8c2bf1d69e1b84251',
    inputs: [
      ['gen-config.mjs', 'f76a0aad2a39a6f07df69cf816f7f1f1d5fecc5d3909c1bd6014bd99cd77383c'],
      '../platformio.ini',
    ],
    sites: [
      [31, 'process', null, 'host', 'Node config generator and PlatformIO upload'],
    ],
  }],
  [esp + 'pressure-mat-relay/firmware/tools/gen-config.mjs', {
    sha256: 'f76a0aad2a39a6f07df69cf816f7f1f1d5fecc5d3909c1bd6014bd99cd77383c',
    inputs: [
      ['../src/main.cpp', '78b59b2d09401714403a988aad18f702ce5e5c80975af1ea42defd0261fdc7d6'],
      '/__app_modules/wellness/fitness/esp32/pressure-mat/MatEvents.h',
      '../src/MatSensor.h',
      '/__app_modules/wellness/fitness/esp32/pressure-mat/PressureMatDetector.h',
      '../platformio.ini',
      ['../tools/gen-config.mjs', 'f76a0aad2a39a6f07df69cf816f7f1f1d5fecc5d3909c1bd6014bd99cd77383c'],
    ],
    sites: [
      [132, 'read', null, 'data', 'firmware inputs digest'],
    ],
  }],
  [esp + 'pressure-mat-relay/firmware/tools/ota.mjs', {
    sha256: '938b8be6a444bc878ff128f1200ebf26fbd570a062a18ace3d9cea996cf24e55',
    inputs: [
      ['gen-config.mjs', 'f76a0aad2a39a6f07df69cf816f7f1f1d5fecc5d3909c1bd6014bd99cd77383c'],
      '../platformio.ini',
      ['espota-stdin.py', 'dce135d14e2fe51a86dcd9a988a6519b3249f3ac17d45f0cb5fe30d8db0ff452'],
    ],
    sites: [
      [41, 'read', null, 'data', 'operator configuration or generated header'],
      [62, 'process', null, 'host', 'Node, PlatformIO and local or SSH espota upload'],
      [144, 'process', 'ssh', 'host', 'remote OTA cleanup'],
    ],
  }],
  [esp + 'pressure-mat-relay/firmware/tools/test-detector.mjs', {
    sha256: '517558015850f7e5e6ed422e49b5198efa4f09c42ac647ce01a7710014caa24d',
    inputs: [
      ['/__app_modules/wellness/fitness/esp32/pressure-mat/test/detector.cpp', 'b986da7031faddaa7f92d971ccff8cd4e41aa9fccf39ea6352e080b30c3c82e8'],
    ],
    sites: [
      [12, 'process', null, 'host', 'C++ compiler'],
      [17, 'process', null, 'host', 'compiled detector'],
    ],
  }],
  [esp + 'rf-blaster/firmware/tools/flash.mjs', {
    sha256: '156e9107ccfc0ca4561298e692881c3e58904f567fa8a02ced563dde5636371c',
    inputs: [
      ['gen-config.mjs', '16ad50aff81f4bd0f631e9794a02bb912e5e8c2fd3e160655501863359b6c980'],
      '../platformio.ini',
    ],
    sites: [
      [36, 'process', null, 'host', 'Node config generator and PlatformIO upload'],
    ],
  }],
  [esp + 'rfid2-relay/firmware/tools/flash.mjs', {
    sha256: '5eaf0bf176ce808f4b0a877777d592a811a3e7a8bedd30ddb400a160ef617e91',
    inputs: [
      ['gen-config.mjs', '0a8720b505b62939589f2ca9f88893b23e3c2a29668005dd74ed2047b5932196'],
      '../platformio.ini',
      ['espota-stdin.py', '5c5555afbbcfc2b0a15e60e49d26ad2fa2d629ab2c67ec64122e645c3e232e48'],
    ],
    sites: [
      [39, 'process', null, 'host', 'Node, PlatformIO and local or SSH espota upload'],
    ],
  }],
  [esp + 'rfid2-relay/firmware/tools/gen-config.test.mjs', {
    sha256: '41b0e31a750917090e25094a82b50d1a799a666da21b2d91b6dbe4e10f4aafe7',
    inputs: [
      ['gen-config.mjs', '0a8720b505b62939589f2ca9f88893b23e3c2a29668005dd74ed2047b5932196'],
    ],
    sites: [
      [24, 'read', null, 'data', 'operator configuration or generated header'],
    ],
  }],
  ['__app_modules/media/media/services/ytdlp-fetch/server.mjs', {
    sha256: '071173dd3b5f41ea06dd09f55910593cc9eadeb601d52e05683a07c808dbffb5',
    sites: [
      [59, 'process', null, 'host', 'yt-dlp'],
      [69, 'read', null, 'data', 'download metadata or media stream'],
      [130, 'process', null, 'host', 'yt-dlp'],
      [229, 'read', null, 'data', 'download metadata or media stream'],
      [233, 'read', null, 'data', 'download metadata or media stream'],
    ],
  }],
])
