import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { readdirSync } from 'node:fs'
import { discover, readYaml } from './discover.mjs'
import { assertBuildTarget, readDevice } from './inventoryReader.mjs'
import { resolve } from './resolve.mjs'
import { build, install, listBuild } from './build.mjs'
import { platformRecord, registry } from './registry.mjs'

const project = fileURLToPath(new URL('../../', import.meta.url))
const string = { type: 'string' }
const options = { root: string, platform: string, source: string, devices: string, android: string, macos: string,
  adapters: string, scales: string, bundles: string, out: string, digest: string, list: string, json: { type: 'boolean' } }

function bundles(dir) {
  const records = new Map()
  if (dir) for (const name of readdirSync(dir).sort()) {
    if (!/\.ya?ml$/.test(name)) continue
    const record = readYaml(join(dir, name), 'bundle')
    if (records.has(record.id)) throw new Error('Duplicate bundle')
    records.set(record.id, record)
  }
  return records
}

function explain(m) {
  const chains = [...m.profiles, ...m.capabilities].flatMap(item => item.chains.map(path => path.join(' -> ')))
  return [m.target.id + ' (' + m.target.platform + ')', ...chains].join('\n')
}

export async function run(argv, io = {}) {
  const print = io.stdout ?? console.log
  const json = value => print(JSON.stringify(value, null, 2))
  const records = io.registry ?? registry
  const checkPlatform = platform => platformRecord(platform, records)
  let native = false
  try {
    const { positionals, values: flags } = parseArgs({ args: argv, options, allowPositionals: true })
    const [command, id] = positionals
    if (flags.platform) checkPlatform(flags.platform)
    const listing = ['platforms', 'profiles'].includes(command)
    if (positionals.length !== (listing ? 1 : 2) ||
      !['platforms', 'profiles', 'inspect', 'validate', 'build', 'install', 'flash', 'logs'].includes(command)) {
      throw new Error('Use device platforms, profiles --platform NAME or inspect|validate|build|install|flash|logs ID')
    }
    const root = io.root ?? flags.root ?? project
    if (command === 'platforms') {
      json([...records].map(([platform, r]) => ({ platform, status: r.status, native: Boolean(r.adapter) })))
      return 0
    }
    if (command === 'profiles') {
      if (!flags.platform) throw new Error('Specify --platform')
      json([...discover(root, flags.platform).keys()].sort())
      return 0
    }
    const device = readDevice(id, { devicesDir: flags.devices, androidDir: flags.android, macosDir: flags.macos,
      scales: flags.scales, adapters: flags.adapters, source: flags.source, ...io.sources, checkPlatform })
    if (flags.platform && device.platform !== flags.platform) throw new Error('Device platform mismatch')
    if (device.source === 'thermal_printers') {
      if (command !== 'inspect') throw new Error('Stock thermal printer has no Dayside firmware. Use inspect')
      json(device)
      return 0
    }
    assertBuildTarget(device)
    const record = checkPlatform(device.platform)
    const m = resolve(device, discover(root, device.platform), io.bundles ?? bundles(flags.bundles), record.providers ?? [])
    if (command === 'inspect') {
      if (flags.json) json(m)
      else print(explain(m))
      return 0
    }
    const adapter = record.adapter?.forDevice?.(device) ?? record.adapter?.forRoot?.(root) ?? record.adapter
    if (command === 'validate') {
      native = true
      const diagnostics = adapter?.validate(m)
      const checks = !diagnostics?.length && adapter?.nativeChecks ? await adapter.nativeChecks(m) : 'unavailable'
      if (!['passed', 'failed', 'unavailable'].includes(checks)) throw new Error('Invalid native check result')
      const messages = adapter?.publicDiagnostics?.(diagnostics)
      json({ static: 'passed', platform: diagnostics ? (diagnostics.length ? 'failed' : 'passed') : 'unavailable',
        native: checks, ...(messages?.length && { diagnostics: messages }) })
      return diagnostics?.length || checks === 'failed' ? 1 : 0
    }
    if (!adapter) throw new Error('Native adapter unavailable for ' + device.platform + '. Use inspect')
    const out = io.out ?? flags.out
    native = true
    if (command === 'build') {
      if (flags.list && !adapter.releaseId) throw new Error('This platform has no release id to list')
      const artifact = await build(m, adapter, out)
      if (flags.list) await listBuild(flags.list, artifact, adapter.releaseId(artifact))
      const { digest, modules, target } = artifact
      json({ digest, modules, target })
    } else if (command === 'logs') {
      for await (const line of adapter.logs(id)) print(line)
    } else {
      await install(m, adapter, out, flags.digest, command, io.authorize)
    }
    return 0
  } catch (error) {
    const report = io.stderr ?? console.error
    report(native || error.code ? 'Device operation failed. Check native tools, output, digest and provisioning' : error.message)
    return 1
  }
}
