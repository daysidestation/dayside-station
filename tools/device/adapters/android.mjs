import { checkArtifact, runTool as run } from '../publicOutput.mjs'
import { createHash, verify } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import AdmZip from 'adm-zip'
import { checkedEntry, isMap, readYaml } from '../discover.mjs'
import { generateRegistration } from '../generateRegistration.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const project = join(root, '__platforms/android')
const sdk = () => process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
const tool = name => join(sdk(), 'build-tools/34.0.0', name)
const reserved = new Set(['debug', 'release', 'main', 'test'])

// Each owner Gradle entry binds one native capability. Read the declaration
// without executing arbitrary owner code during static validation.
function contribution({ id, entry }) {
  if (!/^(?:app\/[\w-]+\/[\w-]+|capability\/[\w-]+)\/[\w-]+$/.test(id))
    throw new Error('Invalid Android owner')
  const parts = id.split('/')
  const module = parts.pop()
  const owner = parts[0] === 'capability' ? '__capabilities' : '__app_modules'
  const expected = [owner, ...parts.slice(1), 'android', module, 'build.gradle'].join('/')
  if (entry !== expected) throw new Error('Android entry outside owner')
  const script = readFileSync(join(root, checkedEntry(root, entry)), 'utf8').trim()
  const name = /^ext\.daysideCapability = '([a-z][a-z0-9-]*)'$/.exec(script)?.[1]
  if (!name) throw new Error('Invalid Android contribution')
  // The declaration, shell and payload sit beside the entry, under the name
  // Gradle and the device file use.
  if (name !== module) throw new Error('Android capability name differs from its folder')
  const base = expected.slice(0, -'build.gradle'.length)
  const meta = readYaml(join(root, checkedEntry(root, base + 'capability.yml')), 'capability')
  const has = path => existsSync(join(root, base, path))
  const projects = ['shell', 'payload'].filter(half => has(half + '/build.gradle'))
    .map(half => checkedEntry(root, base + half + '/build.gradle'))
  if (!projects.length || has('payload/build.gradle') !== Boolean(meta.entry))
    throw new Error('Incomplete Android capability declaration')
  // A shell half can consist entirely of resources or manifest declarations.
  const shellClasses = has('shell/src/main/java') || has('shell/src/main/kotlin')
  const prefix = meta.entry ? meta.entry.slice(0, meta.entry.lastIndexOf('.') + 1)
    : 'dev.daysidestation.dayside.cap.' + name.replaceAll('-', '') + '.'
  return { id, entry, name, projects, payload: meta.entry, shellClasses, prefix, meta }
}

function validateBootstrap(defaults) {
  if (!isMap(defaults)) throw new Error('Invalid Android defaults')
  for (const [key, value] of Object.entries(defaults)) {
    if (!/^[a-zA-Z][\w.-]*$/.test(key)
      || /token|password|credential|secret|totp|apikey|authorization|cookie/i.test(key.replace(/[_.-]/g, ''))
      || !(typeof value === 'string' || typeof value === 'boolean' || Number.isSafeInteger(value)))
      throw new Error('Invalid Android default')
    if (key === 'phone.bindingRequired' && ![true, false, 'true', 'false'].includes(value))
      throw new Error('Invalid Android binding requirement')
    if ((key === 'backend.baseUrl' || key === 'webview.startUrl') && value !== '') {
      if (typeof value !== 'string' || !/^https:\/\/[a-zA-Z0-9.-]+(:\d+)?(\/[^{}\s\\]*)?$/.test(value)
        || !URL.canParse(value) || (key === 'backend.baseUrl' && new URL(value).pathname !== '/'))
        throw new Error('Invalid Android origin')
    }
  }
}

function inputs(manifest, privateDefaults = {}) {
  const { target, modules, profiles, roots, edges } = manifest
  const { id, android = { minSdk: 29, targetSdk: 33 }, shell = { versionCode: 1, versionName: '0.1' },
    control = { bind: 'none', port: 8780, lifelinePort: 8781 } } = target
  if (target.platform !== 'android' || typeof id !== 'string' || !/^[a-z][a-z0-9]*$/.test(id) || reserved.has(id)
    || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/i.test(target.package))
    throw new Error('Invalid Android identity')
  if (target.variant !== undefined && target.variant !== id) throw new Error('Android flavor must match the device ID')
  if (![android.minSdk, android.targetSdk].every(Number.isInteger) || android.minSdk < 26
    || android.minSdk > android.targetSdk || android.targetSdk > 35 || shell.versionCode < 1
    || control.port === control.lifelinePort || [control.port, control.lifelinePort].some(p => p < 1024 || p > 65535))
    throw new Error('Invalid Android configuration')

  // Resolved edges point from request to dependency. DeviceCatalog starts
  // capabilities in list order, so dependencies precede their requesters.
  const ordered = new Map()
  const visited = new Set()
  function visit(profile) {
    const module = profiles.find(p => p.id === profile)?.module
    if (!module || visited.has(profile)) return
    visited.add(profile)
    for (const { from, to } of edges) if (from === profile) visit(to)
    if (!ordered.has(module)) ordered.set(module, contribution(modules.find(m => m.id === module)))
  }
  roots.forEach(visit)
  const selected = [...ordered.values()]
  const capabilities = selected.map(c => c.name)
  if (selected.length !== modules.length || new Set(capabilities).size !== modules.length)
    throw new Error('Incomplete or duplicate Android contributions')
  for (const { name, meta } of selected) {
    if (meta.native && !target.abis?.length) throw new Error('Missing Android ABIs')
    if (meta.requires?.some(dep => !capabilities.includes(dep))
      || meta.startsAfter?.some(dep => capabilities.indexOf(dep) > capabilities.indexOf(name)))
      throw new Error('Invalid Android dependency order')
  }
  validateBootstrap(privateDefaults)
  if ([true, 'true'].includes(privateDefaults['phone.bindingRequired']) &&
    !(privateDefaults['backend.baseUrl'] || privateDefaults['webview.startUrl']))
    throw new Error('Missing Android enrollment origin')
  const defaults = { ...privateDefaults }
  for (const settings of Object.values(manifest.settings)) {
    for (const [key, value] of Object.entries(settings)) {
      if (Object.hasOwn(defaults, key) && defaults[key] !== value) throw new Error('Conflicting Android settings')
      Object.defineProperty(defaults, key, { enumerable: true, value })
    }
  }
  const device = { id, package: target.package, android, control, shell, abis: target.abis, capabilities, defaults }
  const registration = JSON.parse(generateRegistration(manifest)[0].content)
  registration.projects = ['shell/build.gradle', 'payload/build.gradle', ...selected.flatMap(c => c.projects)]
  return { device, registration }
}

async function generate(manifest, stage, privateDefaults) {
  const { device, registration } = inputs(manifest, privateDefaults)
  const { target, modules } = registration
  await mkdir(join(stage, 'devices'))
  await mkdir(join(stage, 'assets'))
  await writeFile(join(stage, 'registration.json'), JSON.stringify(registration))
  await writeFile(join(stage, 'devices', device.id + '.yml'), JSON.stringify(device), { mode: 0o600 })
  await writeFile(join(stage, 'assets/device-selection.json'), JSON.stringify({ target, modules }))
}

async function gradle(stage, assemble) {
  const registration = join(stage, 'registration.json')
  const { target: { id } } = JSON.parse(await readFile(registration))
  const cap = id[0].toUpperCase() + id.slice(1)
  const env = { ...process.env, DAYSIDE_ANDROID_DEVICES: join(stage, 'devices'),
    DAYSIDE_ANDROID_BUILD: join(stage, 'build'), ANDROID_HOME: sdk() }
  delete env.DAYSIDE_ANDROID_TOKENS
  delete env.DAYSIDE_BASE_PATH
  const options = { cwd: project, env, maxBuffer: 16 * 1024 * 1024 }
  const tasks = [':shell:check' + cap + 'MergedManifest']
  // Validate effective defaults against the selected owners' runtime rules,
  // including destination formats, unknown settings and secret exclusions.
  tasks.push(':payload:test' + cap + 'DebugUnitTest', '--tests',
    '*DeviceDefaultsTest.thisDevicesCapabilitiesRegisterAndItsDefaultsApply')
  if (assemble) tasks.push(':shell:assemble' + cap + 'Debug')
  await run('bash', ['gradlew', '--offline', '-PdeviceRegistration=' + registration, ...tasks], options)
  if (assemble) {
    await run(process.execPath, ['tools/verify-build.mjs', id], options)
    return join(stage, 'build/shell/outputs/apk', id, 'debug', 'shell-' + id + '-debug.apk')
  }
}

// Only class_defs identify compiled classes. Descriptor strings alone also
// include references to classes that are intentionally absent from this dex.
function definitions(archive) {
  const classes = new Set()
  for (const file of archive.getEntries().filter(e => /^classes\d*\.dex$/.test(e.entryName))) {
    const dex = file.getData()
    const word = offset => dex.readUInt32LE(offset)
    const strings = word(60), types = word(68), count = word(96), start = word(100)
    for (let i = 0; i < count; i++) {
      const type = word(start + 32 * i)
      const descriptor = word(types + 4 * type)
      let offset = word(strings + 4 * descriptor)
      while (dex.readUInt8(offset++) & 128) {} // Skip the ULEB128 length.
      classes.add(dex.toString('utf8', offset + 1, dex.indexOf(0, offset) - 1).replaceAll('/', '.'))
    }
  }
  return classes
}

async function inspectArtifact(path) {
  const bytes = await readFile(path)
  checkArtifact(bytes, true)
  const apk = new AdmZip(bytes)
  const { target, modules } = JSON.parse(apk.readAsText('assets/device-selection.json'))
  const { stdout } = await run(tool('aapt2'), ['dump', 'badging', path])
  if (/package: name='([^']+)'/.exec(stdout)?.[1] !== target.package) throw new Error('Wrong application ID')
  const signer = await run(tool('apksigner'), ['verify', '--print-certs-pem', path])
  const shell = definitions(apk)
  const jar = apk.readFile('assets/payload-baked.jar')
  const payload = definitions(new AdmZip(jar))
  if (!payload.has('dev.daysidestation.dayside.payload.Main') || !shell.has('dev.daysidestation.dayside.shell.ShellService'))
    throw new Error('Incomplete Android base')
  const selected = modules.map(contribution)
  const proof = apk.readAsText('assets/payload-baked.proof')
  const certificates = signer.stdout.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g)
  const [signature, format, id, pkg, api, digest, capabilities, declarations] = proof.split('\n')
  if (certificates?.length !== 1 || proof.split('\n').length !== 8 || format !== 'DaysidePayload1'
    || id !== target.id || pkg !== target.package || !/^[0-9a-f]{64}$/.test(api) || !declarations
    || declarations.split(',').filter(d => /^application:[0-9a-f]{64}$/.test(d)).length !== 1
    || capabilities !== ['base', ...selected.map(c => c.name)].sort().join(',')
    || digest !== createHash('sha256').update(jar).digest('hex')
    || !verify('sha256', Buffer.from(proof.slice(signature.length + 1)), certificates[0], Buffer.from(signature, 'base64')))
    throw new Error('Invalid signed Android payload selection')
  checkAndroidClasses(selected, shell, payload)
  for (const c of selected) {
    if ((c.payload && !payload.has(c.payload)) || (c.shellClasses && ![...shell].some(name => name.startsWith(c.prefix + 'shell.'))))
      throw new Error('Incomplete Android capability')
  }
  return { path, target, modules: selected.map(c => c.id), digest: createHash('sha256').update(bytes).digest('hex') }
}

export function checkAndroidClasses(selected, shell, payload) {
  // Device ownership retained the admin component name when it left lockdown.
  const receiver = 'dev.daysidestation.dayside.cap.lockdown.shell.DaysideAdminReceiver'
  const ownsReceiver = selected.some(c => c.name === 'device-owner'
    && Array.isArray(c.meta.exported) && c.meta.exported.includes(receiver))
  for (const classes of [shell, payload]) {
    for (const name of classes) {
      if (!name.startsWith('dev.daysidestation.dayside.cap.')) continue
      if (classes === shell && ownsReceiver && name === receiver) continue
      if (!selected.some(c => name.startsWith(c.prefix))) throw new Error('Unselected Android class')
    }
  }
}

// Keep private inputs on a per-operation adapter. Inspection never binds
// them. A change also invalidates the private build pointer used by install.
function bind(privateDefaults = {}) {
  const fingerprint = createHash('sha256').update(JSON.stringify(privateDefaults)).digest('hex')
  return {
    toolchain: 'gradle-8.9/agp-8.7.3/jdk-17/android-35/build-tools-34.0.0:' + fingerprint,
    validate(manifest) {
      try { inputs(manifest, privateDefaults); return [] } catch (error) { return [error.message] }
    },
    async nativeChecks(manifest) {
      if (!sdk() || !existsSync(tool('aapt2'))) return 'unavailable'
      const stage = await mkdtemp(join(tmpdir(), 'android-check-'))
      try {
        await generate(manifest, stage, privateDefaults)
        await gradle(stage, false)
        return 'passed'
      } catch {
        return 'failed'
      } finally {
        await rm(stage, { recursive: true, force: true })
      }
    },
    generate: (manifest, stage) => generate(manifest, stage, privateDefaults),
    compile: stage => gradle(stage, true),
    inspectArtifact,
  }
}

export const android = { ...bind(), forDevice: device => bind(device.record?.defaults) }
