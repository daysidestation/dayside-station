import { checkArtifact, runToolSync } from '../publicOutput.mjs'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { buildSync } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { buildDispatchApp } from '../dispatchApp.mjs'
import { chromiumPackage } from '../../../__platforms/chromium/shell/package.mjs'
import { checkedEntry } from '../discover.mjs'
import { generateRegistration } from '../generateRegistration.mjs'

const repo = fileURLToPath(new URL('../../../', import.meta.url))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

function compose(manifest, root) {
  const registration = JSON.parse(generateRegistration(manifest)[0].content)
  const variant = manifest.target.variant ?? 'extension'
  if (variant !== 'extension' || manifest.profiles.some(p => p.constraints.target !== variant))
    throw new Error('Incompatible Chromium target')
  for (const { id, module, entry } of manifest.modules) {
    const owner = id.slice(0, id.lastIndexOf('/')).replace(/^app\//, '__app_modules/').replace(/^capability\//, '__capabilities/')
    if (entry !== owner + '/chromium/' + module + '/index.js') throw new Error('Unexpected extension module')
  }
  return chromiumPackage(registration, path => readFileSync(join(root, checkedEntry(root, path))), manifest.station)
}

/**
 * The manifest with its build number: how many commits the source has, as the fourth part of the version. Chrome shows
 * it, so a person can tell which build they run. A build with uncommitted changes says so. Without Git, as in an
 * unpacked source archive, the version stays as it is.
 */
export function numbered(manifest, root) {
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  let build, changed
  try {
    if (git('rev-parse', '--is-shallow-repository') === 'true') return manifest
    build = Number(git('rev-list', '--count', 'HEAD'))
    changed = git('status', '--porcelain', '--untracked-files=no') !== ''
  } catch { return manifest }
  // Chrome takes no part above 65535.
  const version = `${manifest.version}.${build % 65536}`
  return { ...manifest, version, ...(changed && { version_name: version + ' with local changes' }) }
}

export function extensionManifest(manifest) {
  return JSON.parse(compose(manifest, repo).get('manifest.json'))
}

function inspectArtifact(path) {
  const bytes = readFileSync(path)
  checkArtifact(bytes, true)
  // Dispatch's own screens are one file of about 1 MB, which is where Node stops reading a tool's output by itself.
  const extract = file => runToolSync('unzip', ['-p', path, file], { maxBuffer: 1e8 })
  const { target, modules, files } = JSON.parse(extract('selection.json'))
  const names = runToolSync('unzip', ['-Z1', path], { encoding: 'utf8' }).trim().split('\n')
  if (names.length !== Object.keys(files).length + 1 || new Set(names).size !== names.length
      || !names.includes('manifest.json') || !names.includes('features.js'))
    throw new Error('Unexpected extension contents')
  for (const [name, digest] of Object.entries(files)) {
    if (!/^[a-z0-9-]+\.(js|html|css|json|png|woff2)$/.test(name) || !names.includes(name) || hash(extract(name)) !== digest)
      throw new Error('Invalid extension file')
  }
  return { path, target, modules, digest: hash(bytes) }
}

function chromiumAdapter(root) {
  return {
    forRoot: chromiumAdapter,
    toolchain: 'chromium-extension-mv3-v2',
    validate(manifest) {
      try {
        compose(manifest, root)
        return []
      } catch {
        return ['Invalid Chromium selection or inputs']
      }
    },
    async generate(manifest, dir) {
      const packaged = compose(manifest, root)
      packaged.set('manifest.json', Buffer.from(JSON.stringify(numbered(JSON.parse(packaged.get('manifest.json')), root), null, 2) + '\n'))
      const out = join(dir, 'extension')
      mkdirSync(out)
      for (const [name, bytes] of packaged) writeFileSync(join(out, name), bytes)
      const background = mkdtempSync(join(dir, 'background-'))
      await buildDispatchApp(root, { screens: out, background }, JSON.parse(packaged.get('manifest.json')).version)
      // One file: on a busy machine Chromium sometimes never started a
      // background worker that had to load imports.
      for (const [name, bytes] of packaged) if (name.endsWith('.js')) writeFileSync(join(background, name), bytes)
      // Its folder is the working one, or the file would name this computer's folders and the person whose they are.
      buildSync({ absWorkingDir: background, entryPoints: [join(background, 'shell-worker.js')], outfile: join(out, 'shell-worker.js'), bundle: true, format: 'iife', allowOverwrite: true, logLevel: 'silent' })
      rmSync(background, { recursive: true })
      const files = Object.fromEntries(readdirSync(out).sort().map(name => [name, hash(readFileSync(join(out, name)))]))
      writeFileSync(join(out, 'selection.json'), JSON.stringify({
        target: manifest.target, modules: manifest.modules.map(m => m.id), files
      }))
    },
    compile(dir) {
      const path = join(dir, 'extension.zip')
      runToolSync('zip', ['-qrX', path, '.'], { cwd: join(dir, 'extension') })
      return path
    },
    inspectArtifact,
    install() { throw new Error('Load the unpacked extension in Chromium') },
    logs() { throw new Error('Use the extension service worker console in Chromium') },
  }
}

export const chromium = chromiumAdapter(repo)
