import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parse, stringify } from 'yaml'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')

function location(manifest, adapter, out) {
  if (!out) throw new Error('Specify --out for private build outputs')
  if (typeof adapter.toolchain !== 'string' || !adapter.toolchain.trim()) throw new Error('Missing toolchain identity')
  if (adapter.validate(manifest).length !== 0) throw new Error('Platform validation failed')
  const key = hash(JSON.stringify([manifest, adapter.toolchain]))
  const dir = resolve(out, hash(JSON.stringify(manifest.target)))
  return { dir, key, pointer: join(dir, 'current.json') }
}

async function inspect(manifest, adapter, dir, file) {
  const path = resolve(dir, file)
  if (!path.startsWith(dir + sep) || await realpath(path) !== path || !(await lstat(path)).isFile()) {
    throw new Error('Expected a regular artifact inside the fresh build')
  }
  const artifact = await adapter.inspectArtifact(path)
  if (!isDeepStrictEqual(artifact.target, manifest.target)) throw new Error('Wrong artifact target')
  if (!Array.isArray(artifact.modules) || !isDeepStrictEqual([...artifact.modules].sort(), manifest.modules.map(m => m.id).sort())) {
    throw new Error('Packaged modules differ from selection')
  }
  if (artifact.path !== path || artifact.digest !== hash(await readFile(path))) throw new Error('Wrong artifact digest')
  return artifact
}

// A single rename publishes a verified generation. Keep older generations for recovery.
export async function build(manifest, adapter, out) {
  const { dir, key, pointer } = location(manifest, adapter, out)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const stage = await mkdtemp(join(await realpath(dir), key + '-'))
  const temp = pointer + '.' + randomUUID()
  try {
    await adapter.generate(manifest, stage)
    const artifact = await inspect(manifest, adapter, stage, await adapter.compile(stage))
    await writeFile(temp, JSON.stringify({ key, stage, path: artifact.path, digest: artifact.digest }), { flag: 'wx' })
    await rename(temp, pointer)
    return artifact
  } catch (error) {
    await rm(temp, { force: true })
    await rm(stage, { recursive: true, force: true })
    throw error
  }
}

// The newest build of each target, in the file Station's device registry reads (hardware/device-builds).
export async function listBuild(file, artifact, release, now = new Date()) {
  let list = {}
  try { list = parse(await readFile(file, 'utf8')) ?? {} } catch (error) { if (error.code !== 'ENOENT') throw error }
  const { id, platform } = artifact.target
  list.targets = { ...list.targets, [id]: { form: platform, target: id, id: release, builtAt: now.toISOString() } }
  const temp = file + '.' + randomUUID()
  await writeFile(temp, stringify(list), { flag: 'wx' })
  await rename(temp, file)
}

export async function install(manifest, adapter, out, digest, action, authorize) {
  if (action !== (manifest.target.platform === 'esp32' ? 'flash' : 'install')) throw new Error('Wrong deployment command')
  if (!digest) throw new Error('Specify --digest from the verified build')
  if (!authorize) throw new Error('Signing and provisioning verification unavailable')
  const { dir, key, pointer } = location(manifest, adapter, out)
  const saved = JSON.parse(await readFile(pointer, 'utf8'))
  const prefix = join(await realpath(dir), key + '-')
  if (saved.key !== key || saved.digest !== digest || !saved.stage.startsWith(prefix)
    || !/^[a-zA-Z0-9]{6}$/.test(saved.stage.slice(prefix.length))) throw new Error('Stale build or wrong digest')
  const artifact = await inspect(manifest, adapter, saved.stage, saved.path)
  if (artifact.digest !== digest) throw new Error('Artifact digest changed')
  const checks = await authorize(manifest, artifact, action)
  if (checks?.signed !== true || checks.provisioned !== true || checks.targetVerified !== true) {
    throw new Error('Verify target, signing and provisioning before deployment')
  }
  // The host may take time to verify the connected device. Check the file again
  // at handoff. Native transports must also verify the digest of the bytes sent.
  if (await realpath(artifact.path) !== artifact.path || hash(await readFile(artifact.path)) !== digest) {
    throw new Error('Artifact changed during authorization')
  }
  await adapter.install(artifact, manifest.target.id)
}
