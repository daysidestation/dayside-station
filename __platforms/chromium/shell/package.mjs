import { dirname, join } from 'node:path/posix'
import { DISPATCH_KEY } from '../../../shared/contracts/devices/dispatchExtension.mjs'
import { featureList } from './worker.js'

const home = '__platforms/chromium/shell/'
const shellFiles = ['fonts.css', 'menus.js', 'options.html', 'options.js', 'popup.css', 'popup.html', 'popup.js', 'shell-worker.js', 'shell.css', 'station.js', 'unsent.html', 'unsent.js']
// Written by __docs/assets/branding/construction/export_icons.py.
const icons = Object.fromEntries([16, 32, 48, 128].map(size => [size, `icon-${size}.png`]))
// The brand fonts, copied from frontend/public/fonts/ui. They may not be installed on the computer.
const assets = [...Object.values(icons), 'gabarito.woff2', 'roboto-condensed.woff2']
// The build adds these: Dispatch's own screens and the part that works without one (tools/device/dispatchApp.mjs).
const built = ['app.js', 'app.css', 'background.js', 'pairing.js', 'pair.json', 'station.json']
const reserved = new Set([...shellFiles, ...assets, ...built, 'features.js', 'manifest.json'])

// The shell owns the extension's identity and every surface. A feature may add
// only access and page scripts, so any selection composes.
const shell = () => ({
  manifest_version: 3,
  name: 'Dayside Dispatch',
  // Its id comes from this, and the station knows it by that id. Without it the id would follow the folder it lies in.
  key: DISPATCH_KEY,
  version: '0.0.2',
  description: 'Capture and send to your Dayside Station from any page.',
  permissions: ['activeTab', 'alarms', 'contextMenus', 'storage'],
  // Asked for one address at a time: the person's own station, to show it in the popout, and a site they teach a feature to read.
  optional_host_permissions: ['https://*/*', 'http://*/*'],
  incognito: 'not_allowed',
  icons,
  action: { default_icon: icons, default_title: 'Dayside Dispatch', default_popup: 'popup.html' },
  omnibox: { keyword: 'ds' },
  // The build bundles this file, so it needs no module loading.
  background: { service_worker: 'shell-worker.js' },
  options_page: 'options.html',
})
/** A file of shared/ that a feature uses, by its name in the flat package: contracts/media/selfHosted.mjs is shared-self-hosted.js. */
const sharedName = path => 'shared-' + path.match(/([\w-]+)\.mjs$/)[1].replace(/[A-Z]/g, letter => '-' + letter.toLowerCase()) + '.js'
const additions = new Set(['permissions', 'optional_permissions', 'content_scripts'])

/** `station`: the address of the one station a private build is for. A public build has none, and asks for it. */
export function chromiumPackage(registration, read, station) {
  if (registration.schema !== 1 || registration.target.platform !== 'chromium')
    throw new Error('Invalid Chromium registration')
  const manifest = shell()
  if (station !== undefined) {
    const host = /^https:\/\/([a-z0-9.-]+)(?::\d+)?$/.exec(station)?.[1]
    if (!host) throw new Error('Invalid station address')
    // Loading the build is the consent, so Chrome does not ask for this address.
    manifest.host_permissions = [`https://${host}/*`]
  }
  const result = new Map([...shellFiles, ...assets].map(path => [path, read(home + path)]))
  const features = []
  const entries = new Map()
  const shared = new Map()
  for (const { entry } of registration.modules) {
    if (!entry.endsWith('/index.js')) throw new Error('Invalid Chromium entry')
    const base = entry.slice(0, -'index.js'.length)
    const part = JSON.parse(read(base + 'index.json'))
    // The entry describes the feature, unless it is a page script beside a worker that does.
    const feature = part.worker ?? part.entry
    entries.set(entry, part.entry)
    for (const path of new Set([part.entry, feature, ...(part.files ?? [])])) {
      if (!/^[a-z0-9-]+\.js$/.test(path) || path.startsWith('part-') || result.has(path) || reserved.has(path))
        throw new Error('Invalid or duplicate Chromium input')
      const bytes = read(path === part.entry ? entry : base + path)
      if (!bytes) throw new Error('Missing Chromium input')
      result.set(path, bytes)
    }
    for (const path of part.shared ?? []) {
      if (!/^contracts\/(?:[\w-]+\/)*[\w-]+\.mjs$/.test(path)) throw new Error('Invalid shared Chromium input')
      const name = sharedName(path)
      if (reserved.has(name) || (shared.get(name) ?? path) !== path || (!shared.has(name) && result.has(name))) throw new Error('Invalid or duplicate Chromium input')
      const bytes = read('shared/' + path)
      if (!bytes) throw new Error('Missing Chromium input')
      shared.set(name, path)
      result.set(name, bytes)
    }
    features.push({ entry, path: feature })
    for (const [key, value] of Object.entries(part.manifest ?? {})) {
      if (!additions.has(key)) throw new Error('A feature cannot set ' + key)
      manifest[key] = [...(manifest[key] ?? []), ...value]
    }
  }
  if (!features.length || manifest.content_scripts?.some(script => script.js.some(file => !result.has(file))))
    throw new Error('Incomplete Chromium package')
  manifest.permissions = [...new Set(manifest.permissions)].sort()
  if (manifest.optional_permissions) manifest.optional_permissions =
    [...new Set(manifest.optional_permissions)].filter(p => !manifest.permissions.includes(p)).sort()
  // The archive is flat. Resolve sibling entry imports only against
  // selected modules, without reading any additional sources.
  for (const { entry, path } of features) {
    const linked = result.get(path).toString().replace(/from (['"])(\.\.\/[\w-]+\/index\.js)\1/g, (_, quote, spec) => {
      const name = entries.get(join(dirname(entry), spec))
      if (!name) throw new Error('Unselected Chromium dependency')
      return 'from ' + quote + './' + name + quote
    })
    result.set(path, Buffer.from(linked))
  }
  // The same for shared/: only the files that a feature named.
  for (const [name, bytes] of result) if (name.endsWith('.js') && /from (['"])(?:\.\.\/)+shared\//.test(bytes)) {
    result.set(name, Buffer.from(bytes.toString().replace(/from (['"])(?:\.\.\/)+shared\/([\w/-]+\.mjs)\1/g, (_, quote, path) => {
      if (shared.get(sharedName(path)) !== path) throw new Error('Unselected Chromium dependency')
      return 'from ' + quote + './' + sharedName(path) + quote
    })))
  }
  if (station !== undefined) result.set('station.json', Buffer.from(JSON.stringify({ station }) + '\n'))
  result.set('features.js', featureList(features.map(f => f.path)))
  result.set('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n'))
  return result
}
