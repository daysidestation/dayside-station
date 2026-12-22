import { checkArtifact, runToolSync } from '../publicOutput.mjs'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildSync } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { chromiumPackage } from '../../../__platforms/chromium/shell/package.mjs'
import { checkedEntry } from '../discover.mjs'
import { generateRegistration } from '../generateRegistration.mjs'

const repo = fileURLToPath(new URL('../../../', import.meta.url))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

const runtime = 'electron-v45.8.2-linux-x64'
const runtimeDigest = 'fac4e412c83c71d4fe78c098aba46486db84e76e7511bce28dfe914ee2c737a3'

function terminal(registration, root) {
  const [profile] = registration.profiles
  const [module] = registration.modules
  const settings = registration.settings[profile.id]
  if (registration.target.platform !== 'chromium' || registration.profiles.length !== 1 ||
      profile.constraints.target !== 'terminal' || module.entry !== '__capabilities/screen-host/chromium/terminal/index.js'
      || !['fitness','screen'].includes(settings.app) || !Number.isInteger(settings.timeout)
      || settings.timeout < 8000 || settings.timeout > 24000) throw new Error('Invalid terminal')
  const read = path => readFileSync(join(root,checkedEntry(root,path)))
  const shell = name => read('__platforms/chromium/terminal/' + name)
  return new Map([
    ['resources/app/package.json',JSON.stringify({ name:'dayside-terminal',type:'module',main:'boot.mjs' })],
    ['resources/app/boot.mjs',`import { control } from './control.js'
import { launch } from './main.mjs'
import { app } from 'electron'
launch(control,${JSON.stringify(settings)}).catch(()=>app.exit(1))
`],
    ['resources/app/main.mjs',shell('main.mjs')],
    ['resources/app/policy.mjs',shell('policy.mjs')],
    ['resources/app/control.js',read(module.entry)],
    ['start.sh',shell('start.sh')],['recover.sh',shell('recover.sh')],
    ['readiness',settings.app === 'fitness' ? '/fitness' : '/screen'],
  ])
}

function compose(manifest, root) {
  const registration = JSON.parse(generateRegistration(manifest)[0].content)
  const variant = manifest.target.variant ?? 'extension'
  if (variant === 'terminal') return terminal(registration,root)
  if (variant !== 'extension' || manifest.profiles.some(p => p.constraints.target !== variant))
    throw new Error('Incompatible Chromium target')
  for (const { id, module, entry } of manifest.modules) {
    const owner = id.slice(0, id.lastIndexOf('/')).replace(/^app\//, '__app_modules/').replace(/^capability\//, '__capabilities/')
    if (entry !== owner + '/chromium/' + module + '/index.js') throw new Error('Unexpected extension module')
  }
  return chromiumPackage(registration, path => readFileSync(join(root, checkedEntry(root, path))))
}

export function extensionManifest(manifest) {
  return JSON.parse(compose(manifest, repo).get('manifest.json'))
}

function inspectArtifact(path) {
  const bytes = readFileSync(path)
  checkArtifact(bytes, true)
  const extract = file => runToolSync('unzip', ['-p', path, file])
  const { target, modules, files } = JSON.parse(extract('selection.json'))
  const names = runToolSync('unzip', ['-Z1', path], { encoding: 'utf8' }).trim().split('\n')
  if (target.variant === 'terminal') {
    if (!names.includes('electron') || !names.includes('resources/app/boot.mjs') ||
        names.includes('resources/default_app.asar') || names.includes('resources/app.asar') ||
        new Set(names).size !== names.length) throw new Error('Unexpected terminal contents')
    for (const [name,digest] of Object.entries(files)) {
      if (!/^(resources\/app\/)?[a-z.]+$/.test(name) || !names.includes(name) || hash(extract(name)) !== digest)
        throw new Error('Invalid terminal file')
    }
    return { path,target,modules,digest:hash(bytes) }
  }
  if (names.length !== Object.keys(files).length + 1 || new Set(names).size !== names.length
      || !names.includes('manifest.json') || !names.includes('features.js'))
    throw new Error('Unexpected extension contents')
  for (const [name, digest] of Object.entries(files)) {
    if (!/^[a-z0-9-]+\.(js|html|css|json)$/.test(name) || !names.includes(name) || hash(extract(name)) !== digest)
      throw new Error('Invalid extension file')
  }
  return { path, target, modules, digest: hash(bytes) }
}

function chromiumAdapter(root) {
  return {
    forRoot: chromiumAdapter,
    toolchain: 'chromium-extension-mv3-v1-' + runtime,
    validate(manifest) {
      try {
        compose(manifest, root)
        return []
      } catch {
        return ['Invalid Chromium selection or inputs']
      }
    },
    generate(manifest, dir) {
      const packaged = compose(manifest, root)
      const out = join(dir, manifest.target.variant === 'terminal' ? 'terminal' : 'extension')
      mkdirSync(out)
      const files = {}
      for (const [name, bytes] of packaged) {
        if (name.includes('/')) mkdirSync(join(out,'resources/app'),{recursive:true})
        writeFileSync(join(out, name), bytes, {mode:name.endsWith('.sh') ? 0o755 : 0o644})
        files[name] = hash(bytes)
      }
      const worker = join(out, 'shell-worker.js')
      if (existsSync(worker)) {
        // One file: on a busy machine Chromium sometimes never started a
        // background worker that had to load imports.
        buildSync({ entryPoints: [worker], outfile: worker, bundle: true, format: 'iife', allowOverwrite: true, logLevel: 'silent' })
        files['shell-worker.js'] = hash(readFileSync(worker))
      }
      writeFileSync(join(out, 'selection.json'), JSON.stringify({
        target: manifest.target, modules: manifest.modules.map(m => m.id), files
      }))
    },
    compile(dir) {
      const cwd = join(dir,'terminal')
      if (existsSync(cwd)) {
        const zip = readFileSync(process.env.DAYSIDE_ELECTRON_ZIP)
        if (hash(zip) !== runtimeDigest) throw new Error('Wrong Electron runtime')
        const path = join(dir,'terminal.zip')
        writeFileSync(path,zip)
        runToolSync('zip',['-qd',path,'resources/default_app.asar'])
        runToolSync('zip',['-qrX',path,'.'],{cwd})
        return path
      }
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
