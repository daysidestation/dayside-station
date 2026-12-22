import { createHash } from 'node:crypto'
import { existsSync, realpathSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { operations } from './hostOperations.mjs'

const digest = text => createHash('sha256').update(text).digest('hex')
const kinds = {
  'external-code': ['read'],
  'host-source': ['import', 'process', 'read'],
  'host-link': ['import', 'read'],
  tool: ['process', 'read', 'import'],
  configuration: ['process'],
  mock: ['process'],
  fixture: ['import'],
  npm: ['import', 'read'],
  inspection: ['read', 'process'],
  simulation: ['process'],
  firmware: ['process', 'read'],
  toolchain: ['process', 'read', 'path'],
}

// Bind a data read to the enclosing top-level declaration or test and
// the declarations supplying its lexical inputs. Include downstream uses
// of bindings declared by that statement, including property escapes.
// Offsets elsewhere in the file are deliberately absent from this proof.
export function readFingerprint(path, text) {
  const top = p => p.find(p => p.parentPath?.isProgram())
  const consumer = top(path)
  const statements = new Set([consumer])
  const add = p => {
    const statement = top(p)
    if (statement) statements.add(statement)
  }
  const uses = new Set([consumer])
  for (const statement of uses) {
    for (const key of Object.keys(statement.getOuterBindingIdentifiers())) {
      const binding = statement.scope.getBinding(key)
      for (const use of binding?.referencePaths ?? []) {
        const next = top(use)
        if (next) uses.add(next)
      }
    }
  }
  for (const statement of statements) {
    statement.traverse({
      ReferencedIdentifier(ref) {
        const binding = ref.scope.getBinding(ref.node.name)
        if (!binding) return
        add(binding.path)
        for (const write of binding.constantViolations) add(write)
      },
    })
    if (statement === consumer) for (const use of uses) add(use)
  }
  return digest(JSON.stringify([path.node.start - consumer.node.start,
    ...Array.from(statements, s => text.slice(s.node.start, s.node.end))]))
}

// Installed dependencies may share a physical node_modules with another
// worktree. Require the exact package subpath beneath its canonical root.
function installed(root, target) {
  const base = join(root, 'frontend/node_modules')
  const path = join(root, target)
  return existsSync(path) && relative(realpathSync(base), realpathSync(path)) === target.slice('frontend/node_modules/'.length)
}

// A review applies to the exact indexed consumer (and any supplying
// composition roots), never to arbitrary calls under the same pathname.
export function hostEvidence(file, text, files, links, device, destination, root) {
  const record = operations.get(file)
  if (!record) return
  if (record.reads) {
    return (line, kind, spec, path) => {
      if (kind === 'read' && path && record.reads.includes(readFingerprint(path, text)))
        return { type: 'bytes', purpose: record.purpose }
    }
  }
  if (digest(text) !== record.digest) return
  const { type, purpose, sites, targets = [], callers = {} } = record
  const indexed = path => files.has(path) && ![...links.keys()].some(key => path === key || path.startsWith(key + '/'))
  for (const [path, expected] of Object.entries(record.scripts ?? {})) {
    if (!indexed(path)) return
    let scripts
    try { scripts = JSON.parse(files.get(path)).scripts } catch { return }
    for (const name of Object.keys(expected)) {
      if (scripts?.[name] !== expected[name]) return
      for (const hook of ['pre', 'post']) {
        if (scripts[hook + name] !== expected[hook + name]) return
      }
    }
  }
  for (const [path, hash] of Object.entries(callers))
    if (!indexed(path) || !files.get(path) || digest(files.get(path)) !== hash) return
  // esbuild onLoad tests select modules by suffix. Another matching
  // implementation (including a device file) makes that selection ambiguous.
  if (text.includes('.onLoad(')) {
    for (const [, suffix] of text.matchAll(/args\.path\.endsWith\('([^']+)'\)/g)) {
      const candidates = [...files.keys()].filter(path => path.endsWith(suffix))
      if (candidates.length !== 1 || !targets.includes(candidates[0])) return
    }
  }
  for (const target of targets) {
    if (type === 'external-code') {
      const lock = 'frontend/package-lock.json'
      if (!indexed(lock) || !installed(root, target)) return
      const entry = 'node_modules/' + record.packageName
      if (!target.startsWith('frontend/' + entry + '/')) return
      try {
        const { packages } = JSON.parse(files.get(lock))
        if (packages[entry]?.integrity !== record.integrity) return
        if (digest(readFileSync(join(root, target))) !== record.entryDigest) return
      } catch { return }
      continue
    }
    if (type === 'npm') {
      if (!installed(root, target)) return
      continue
    }
    if (!indexed(target)) return
    if (!device(target) && !device(destination(target))) continue
    // Only explicit test inspection and platform tooling contracts can
    // name device inputs. Never infer permission from a general host review.
    if (type === 'inspection' && file.startsWith('tests/unit/device/')) continue
    if (type === 'firmware' && target.endsWith('/firmware/tools/gen-config.mjs')) continue
    if (type === 'toolchain' && target.endsWith('/gradlew')) continue
    if (type === 'simulation' && destination(target) === '__app_modules/wellness/fitness/services/fitness-controller/simulation.mjs') continue
    return
  }
  return (line, kind, spec) => {
    if (!kinds[type]?.includes(kind) || !sites.includes([kind, line, ...(spec ? [spec] : [])].join(':'))) return
    return { type, purpose, targets }
  }
}
