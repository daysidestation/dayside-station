import { checkArtifact, runToolSync } from '../publicOutput.mjs'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { checkedEntry } from '../discover.mjs'
import { generatePackage, registration } from '../../../__platforms/macos/tools/generate-package.mjs'

const run = (cwd, command, args, options = {}) => runToolSync(command, args, {
  cwd, maxBuffer: 64 * 1024 * 1024, ...options,
})
const contents = 'StationMenu.app/Contents'
const binary = contents + '/MacOS/StationMenu'
const metadata = contents + '/Resources/selection.json'

function validate(m) {
  try {
    if (m.target.platform !== 'macos' || !/^[a-zA-Z][a-zA-Z0-9-]*$/.test(m.target.id)) {
      throw new Error('Invalid menu bundle suffix')
    }
    generatePackage(m)
    registration(m)
    const shortcuts = new Map()
    for (const p of m.profiles) {
      const key = m.settings[p.id].shortcut?.trim().toLowerCase()
      if (!key) continue
      if (shortcuts.has(key)) throw new Error(shortcuts.get(key) + ' and ' + p.id + ' conflict on ' + key)
      shortcuts.set(key, p.id)
    }
    return []
  } catch (error) {
    return [error.message]
  }
}

function generate(m, dir, root, configuration) {
  const diagnostics = validate(m)
  if (diagnostics.length) throw new Error(diagnostics[0])
  const { bundleID, profile, build } = configuration(m)
  if (!/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/.test(bundleID)) throw new Error('Invalid bundle identifier')
  for (const { module, entry, id } of m.modules) {
    const owner = id.slice(0, id.lastIndexOf('/')).replace(/^app\//, '__app_modules/').replace(/^capability\//, '__capabilities/')
    if (entry !== owner + '/macos/' + module + '/Module.swift') throw new Error('Unexpected module path')
    checkedEntry(root, entry)
    const destination = join(dir, 'Sources', module)
    mkdirSync(destination, { recursive: true })
    for (const file of readdirSync(join(root, dirname(entry)))) {
      if (!file.endsWith('.swift')) continue
      const source = checkedEntry(root, dirname(entry) + '/' + file)
      copyFileSync(join(root, source), join(destination, file))
    }
  }
  mkdirSync(join(dir, 'Sources/StationMenu'))
  writeFileSync(join(dir, 'Package.swift'), generatePackage(m))
  writeFileSync(join(dir, 'Sources/StationMenu/StationEntry.swift'), registration(m))
  mkdirSync(join(dir, contents, 'MacOS'), { recursive: true })
  mkdirSync(join(dir, contents, 'Resources'))
  writeFileSync(join(dir, metadata), JSON.stringify({ target: m.target, modules: m.modules.map(({ id, module }) => ({ id, module })) }))
  writeFileSync(join(dir, contents, 'Resources/profile.json'), JSON.stringify(profile))
  const audio = m.profiles.some(p => p.constraints.microphone === true)
  const camera = m.profiles.some(p => p.constraints.camera === true)
  const bluetooth = m.profiles.some(p => p.constraints.bluetooth === true)
  const plist = (file, values) => {
    writeFileSync(file, JSON.stringify(values))
    run(dir, 'plutil', ['-convert', 'xml1', file])
  }
  plist(join(dir, contents, 'Info.plist'), {
    CFBundleIdentifier: bundleID, CFBundleExecutable: 'StationMenu', CFBundleName: profile.label ?? 'StationMenu',
    CFBundlePackageType: 'APPL', CFBundleVersion: '1', LSMinimumSystemVersion: '14.0', LSUIElement: true,
    ...(audio && { NSMicrophoneUsageDescription: 'Record a voice note when requested.' }),
    ...(camera && { NSCameraUsageDescription: 'Show you on the screen you call.' }),
    ...(bluetooth && { NSBluetoothAlwaysUsageDescription: 'Show and connect the Bluetooth devices paired with this Mac.' }),
    ...(build && { DaysideBuild: build.id, DaysideCommit: build.commit, DaysideBuiltAt: build.builtAt }),
  })
  plist(join(dir, 'permissions.plist'), {
    ...(audio && { 'com.apple.security.device.audio-input': true }),
    ...(camera && { 'com.apple.security.device.camera': true }),
  })
}

function compile(dir) {
  const swift = (...args) => run(dir, 'swift', ['build', '--disable-sandbox', '-c', 'release',
    '--cache-path', join(dir, '.cache'), ...args], { env: { ...process.env, CLANG_MODULE_CACHE_PATH: join(dir, '.clang') } })
  swift()
  copyFileSync(join(swift('--show-bin-path').toString().trim(), 'StationMenu'), join(dir, binary))
  run(dir, 'codesign', ['--force', '--sign', '-', '--timestamp=none', '--entitlements', 'permissions.plist', 'StationMenu.app'])
  run(dir, 'codesign', ['--verify', '--strict', 'StationMenu.app'])
  run(dir, 'tar', ['-cf', 'menu.tar', 'StationMenu.app'])
  return join(dir, 'menu.tar')
}

function inspectArtifact(path) {
  const bytes = readFileSync(path)
  checkArtifact(bytes)
  const dir = mkdtempSync(join(dirname(path), '.inspect-'))
  try {
    const extract = file => run(dir, 'tar', ['-xOf', path, file])
    const { target, modules } = JSON.parse(extract(metadata))
    writeFileSync(join(dir, 'app'), extract(binary))
    const symbols = run(dir, 'nm', ['app']).toString()
    const linked = [...symbols.matchAll(/ T _\$s(\d+)([A-Z]\w*)12RegistrationO7installyyFZ$/gm)]
      .map(([, length, name]) => name.length === Number(length) ? name : null)
    if (linked.length !== modules.length || modules.some(({ module, id }) =>
      !linked.includes(module) || !id.endsWith('/' + module))) {
      throw new Error('Linked Swift registrations differ from packaged selection')
    }
    return { path, target, modules: modules.map(m => m.id),
      digest: createHash('sha256').update(bytes).digest('hex') }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function macAdapter(root, configuration = m => ({
  bundleID: 'org.dayside.menu.' + m.target.id, profile: { settings: m.settings },
})) {
  return {
    toolchain: 'swift-5.10-macos14-menu-1', validate,
    publicDiagnostics: diagnostics => diagnostics.filter(message => message.includes(' conflict on ')),
    generate: (m, dir) => generate(m, dir, root, configuration), compile, inspectArtifact,
    nativeChecks: () => process.platform === 'darwin' ? nativeChecks() : 'unavailable',
    async install() { throw new Error('Ad hoc builds cannot be deployed') },
    async *logs() { throw new Error('No provisioned log source') },
  }
}

function nativeChecks() {
  try {
    return /Swift version 5\.10\b/.test(run('.', 'swift', ['--version']).toString()) ? 'passed' : 'failed'
  } catch { return 'unavailable' }
}

export const macos = { ...macAdapter('.'), forRoot: macAdapter }
