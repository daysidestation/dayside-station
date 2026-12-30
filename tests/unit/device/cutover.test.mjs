import { execFileSync, spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path/posix'
import { expect, it, vi } from 'vitest'

// Each case walks real files or compiles the contract: on a busy host that can exceed the default limit.
vi.setConfig({ testTimeout: 120_000 });

it('moves every tracked path out of the retired roots', () => {
  const paths = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).split('\0')
  expect(paths.filter(p => /^_extensions(?:\/|$)|\/satellites(?:\/|$)/.test(p))).toEqual([])
})

// Slow work: on a busy host it can exceed the single-test default.
it('does not admit a nearer npm package from a tracked node_modules descendant', { timeout: 120_000 }, async () => {
  const { deviceEvidence } = await import('../../../tools/device/deviceEvidence.mjs')
  const { deviceOperations } = await import('../../../tools/device/deviceOperations.mjs')
  const file = '__platforms/esp32/targets/ticalc-relay/firmware/tools/test-native.mjs'
  const record = deviceOperations.get(file)
  const files = new Map()
  for (const input of [...record.inputs, '/' + file]) {
    const name = Array.isArray(input) ? input[0] : input
    const path = name.startsWith('/') ? name.slice(1) : join(dirname(file), name)
    files.set(path, execFileSync('git', ['show', ':' + path], {encoding:'utf8'}))
  }
  const run = () => deviceEvidence(file, files.get(file), files, new Map(), path => path)?.(34, 'process', 'npm')
  expect(run()?.scope).toBe('host')
  files.set('__platforms/esp32/node_modules/local/package.json', '{}')
  expect(run()).toBeUndefined()
})

it('rejects live references to retired roots and source aliases', () => {
  const result = spawnSync('git', ['grep', '--cached', '-InE', '(_extensions|#extensions|@extensions)/|/satellites/[[:alnum:]_-]', '--',
    '*.mjs', '*.js', '*.jsx', '*.ts', '*.tsx', '*.py', '*.sh', '*.gradle', '*.kt', '*.java', '*.cpp', '*.h',
    '*.json', '*.yml', '*.yaml', '*.md', '.gitignore', '*Dockerfile*',
    ':(exclude)__docs/superpowers/**', ':(exclude)__docs/reference/core/device-targets.yml',
    ':(exclude)tests/unit/device/inventory.test.mjs',
    ':(exclude)tests/unit/tooling/auditPublicTree.test.mjs', ':(exclude)scripts/access/api-contract-baseline',
  ], { encoding: 'utf8' })
  // One historical reference describes the retired USB scanner.
  expect([0, 1]).toContain(result.status)
  expect(result.stdout.split('\n').filter(Boolean).filter(line =>
    !/^__platforms\/esp32\/targets\/content-barcode-relay\/DEV-STATUS.md:\d+:.*_extensions\/barcode-scanner\b/.test(line)
  )).toEqual([])

  const stage = execFileSync('git', ['ls-files', '--stage', '-z'], { encoding: 'utf8', maxBuffer: 16e6 })
  for (const item of stage.split('\0').filter(row => row.startsWith('120000 '))) {
    const path = item.split('\t')[1]
    const target = execFileSync('git', ['show', ':' + path], { encoding: 'utf8' })
    for (const name of [path, join(dirname(path), target)]) {
      expect(name).not.toMatch(/(?:^|\/)(?:_extensions|__platforms|satellites)(?:\/|$)|(?:__app_modules\/[^/]+\/[^/]+|__capabilities\/[^/]+)\/(?:services|integrations|esp32|android|chromium|macos)(?:\/|$)/)
    }
  }
}, 60_000) // Searches every tracked file: seconds on a busy computer.

it('packages only the fitness simulation process and the shared receiver protocol from independent services', () => {
  // The service rules use a subset of globs shared by Docker and git.
  const roots = [':(glob)__app_modules/*/*/services/**', ':(glob)__capabilities/*/services/**']
  const list = (...args) => execFileSync('git', ['ls-files', '-z', ...args, '--', ...roots], {encoding: 'utf8'}).split('\0').filter(Boolean)
  const excluded = new Set(list('--cached', '--ignored', '--exclude-from=tools/docker/Dockerfile.dockerignore'))
  expect(list().filter(path => !excluded.has(path))).toEqual([
    '__app_modules/wellness/fitness/services/fitness-controller/simulation.mjs',
    // The station's recording runtime: imagePackaging.test.mjs beside it.
    '__app_modules/wellness/fitness/services/fitness-controller/src/receiverControl.mjs',
    '__app_modules/wellness/fitness/services/fitness-controller/src/receiverSocket.mjs',
    '__app_modules/wellness/fitness/services/fitness-controller/src/recordingSampleProjection.mjs',
  ])
})

it('the image holds every file its pages take from a device package', () => {
  const git = (...args) => { try { return execFileSync('git', args, {encoding: 'utf8', maxBuffer: 1 << 28}) } catch (error) { if (error.status === 1) return ''; throw error } }
  const excluded = new Set(git('ls-files', '-z', '--cached', '--ignored', '--exclude-from=tools/docker/Dockerfile.dockerignore').split('\0'))
  const imports = git('grep', '-E', "(from|import) *\\(?'\\.[^']*/(chromium|android|macos|esp32)/[^']*'", '--', '__app_modules', '__capabilities', '__backend/src', 'frontend/src', 'shared')
  const missing = imports.split('\n').filter(Boolean).map(line => [line.slice(0, line.indexOf(':')), line.match(/'(\.[^']*)'/)[1]])
    .filter(([from]) => !excluded.has(from) && !/\.test\.[a-z]+$/.test(from))
    .map(([from, to]) => [from, join(dirname(from), to)]).filter(([, to]) => excluded.has(to))
  expect(missing).toEqual([])
}, 60_000) // reads every tracked file
