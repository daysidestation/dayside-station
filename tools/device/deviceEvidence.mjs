import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path/posix'
import { deviceOperations } from './deviceOperations.mjs'

const digest = text => createHash('sha256').update(text).digest('hex')

// Match the real caller and its real inputs. Only the lookup key is projected.
// Never infer a review from an extension, a tool basename or a device root.
export function deviceEvidence(file, text, files, links, destination) {
  const record = deviceOperations.get(destination(file))
  // Relative cwd assumptions and hardcoded paths require a fresh review on move.
  if (!record || (record.requiresPath && record.requiresPath !== file) || digest(text) !== record.sha256) return
  const linked = path => [...links.keys()].some(key => path === key || path.startsWith(key + '/'))
  const targets = []
  for (const input of record.inputs ?? []) {
    const [name, expected] = Array.isArray(input) ? input : [input]
    const path = name.startsWith('/') ? name.slice(1) : join(dirname(file), name)
    if (!files.has(path) || linked(path)) return
    if (expected && (!files.get(path) || digest(files.get(path)) !== expected)) return
    targets.push(path)
  }
  return (line, kind, spec) => {
    const site = record.sites.find(([at, operation, argument]) =>
      line === at && kind === operation && (argument === (spec ?? null) ||
        (spec && argument?.startsWith('.') && join(dirname(file),argument) === spec)))
    if (!site) return
    const [, , , scope, purpose] = site
    if (spec && linked(spec)) return
    if (spec === 'npm') {
      // npm walks up from the firmware cwd. A nearer package can redirect it.
      for (let dir = dirname(dirname(file)); dir !== '.'; dir = dirname(dir))
        if (files.has(join(dir,'package.json')) || Array.from(files.keys()).some(path =>
          path === join(dir,'node_modules') || path.startsWith(join(dir,'node_modules') + '/'))) return
      let scripts
      try { scripts = JSON.parse(files.get('package.json')).scripts } catch { return }
      if (scripts?.['test:file'] !== 'vitest run --config tests/_infrastructure/config/vitest.config.mjs' ||
        'pretest:file' in scripts || 'posttest:file' in scripts) return
    }
    return { type: 'device-operation', scope, purpose, targets }
  }
}
