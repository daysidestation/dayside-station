import { dirname, join } from 'node:path/posix'
import { workerRegistration } from './worker.js'

// The resolver has already expanded dependencies. A dependency can supply
// the options page and action even when it is absent from the roots.
export function chromiumPackage(registration, read) {
  if (registration.schema !== 1 || registration.target.platform !== 'chromium')
    throw new Error('Invalid Chromium registration')
  const manifest = { manifest_version: 3 }
  const result = new Map()
  const workers = []
  const entries = new Map()
  for (const { entry } of registration.modules) {
    if (!entry.endsWith('/index.js')) throw new Error('Invalid Chromium entry')
    const base = entry.slice(0, -'index.js'.length)
    const part = JSON.parse(read(base + 'index.json'))
    const names = [part.entry, ...(part.files ?? [])]
    if (part.worker) {
      workers.push({ entry, path: part.worker })
      if (part.worker !== part.entry) names.push(part.worker)
    }
    entries.set(entry, part.entry)
    for (const path of names) {
      if (!/^[a-z0-9-]+\.(js|html)$/.test(path) || result.has(path) || path === 'worker.js')
        throw new Error('Invalid or duplicate Chromium input')
      const bytes = read(path === part.entry ? entry : base + path)
      if (!bytes) throw new Error('Missing Chromium input')
      result.set(path, bytes)
    }
    for (const [key, value] of Object.entries(part.manifest)) {
      if (Object.hasOwn(manifest, key) || key === 'background') throw new Error('Duplicate manifest key ' + key)
      manifest[key] = value
    }
  }
  if (!workers.length || !manifest.name || !manifest.version || !result.has(manifest.options_page)
      || manifest.content_scripts?.some(script => script.js.some(file => !result.has(file))))
    throw new Error('Incomplete Chromium package')
  manifest.background = { service_worker: 'worker.js', type: 'module' }
  // The archive is flat. Resolve sibling entry imports only against
  // selected modules, without reading any additional sources.
  for (const { entry, path } of workers) {
    const source = result.get(path).toString()
    const linked = source.replace(/from (['"])(\.\.\/[\w-]+\/index\.js)\1/g, (_, quote, spec) => {
      const name = entries.get(join(dirname(entry), spec))
      if (!name) throw new Error('Unselected Chromium dependency')
      return 'from ' + quote + './' + name + quote
    })
    result.set(path, Buffer.from(linked))
  }
  result.set('worker.js', workerRegistration(workers.map(w => w.path)))
  result.set('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n'))
  return result
}
