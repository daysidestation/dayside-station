import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { plan, runtime } from '../../../__platforms/linux/package.mjs'
import { checkedEntry, readYaml } from '../discover.mjs'
import { checkArtifact, runToolSync } from '../publicOutput.mjs'

const repo = fileURLToPath(new URL('../../../', import.meta.url))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const skipped = new Set(['node_modules', 'test', '__pycache__'])
const compose = (m, root) => plan(m, entry => readYaml(join(root, checkedEntry(root, entry)), 'module'))

function* walk(dir, prefix = '') {
  for (const name of readdirSync(dir).sort()) {
    const info = lstatSync(join(dir, name))
    if (info.isDirectory()) yield* walk(join(dir, name), prefix + name + '/')
    else if (info.isFile()) yield prefix + name
    else throw new Error('Unexpected file type')
  }
}

function copy(root, from, to) {
  const info = lstatSync(join(root, from))
  if (info.isDirectory()) {
    for (const name of readdirSync(join(root, from))) {
      if (!skipped.has(name)) copy(root, from + '/' + name, join(to, name))
    }
    return
  }
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(join(root, checkedEntry(root, from)), to)
}

// Locked packages only, without install scripts. Native code comes prebuilt in
// the package: keep the Linux binaries this runtime can load, drop the rest.
function npm(dir) {
  runToolSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: dir, maxBuffer: 1 << 26 })
  rmSync(join(dir, 'node_modules/.bin'), { recursive: true, force: true })
  for (const file of [...walk(join(dir, 'node_modules'))]) {
    const match = /(?:^|\/)prebuilds\/([^/]+)\//.exec(file)
    if (match && match[1] !== 'linux-x64') rmSync(join(dir, 'node_modules', file))
  }
}

function wheels(dir, requirements) {
  const files = join(dir, '.wheels')
  runToolSync('python3', ['-m', 'pip', 'download', '--no-deps', '--require-hashes', '--only-binary=:all:',
    '--implementation', 'cp', '--python-version', runtime.python, '--abi', 'cp' + runtime.python.replace('.', ''),
    '--platform', 'manylinux2014_x86_64', '--dest', files, '-r', requirements], { cwd: dir, maxBuffer: 1 << 26 })
  for (const wheel of readdirSync(files)) runToolSync('unzip', ['-q', '-o', join(files, wheel), '-d', join(dir, 'python')])
  rmSync(files, { recursive: true })
}

function generate(m, dir, root) {
  const { modules, host } = compose(m, root)
  const out = join(dir, 'release')
  mkdirSync(join(out, 'units'), { recursive: true })
  for (const module of modules) {
    const target = join(out, module.folder)
    copy(root, module.dir, target)
    if (module.terminal) copy(root, '__platforms/linux/terminal', join(target, 'terminal'))
    for (const [to, from] of Object.entries(module.copy)) copy(root, module.owner + '/' + from, join(target, to))
    for (const unit of [...module.units, ...module.userUnits]) {
      copyFileSync(join(target, unit), join(out, 'units', unit))
      rmSync(join(target, unit))
    }
    for (const { url, sha256, to } of module.sources) {
      mkdirSync(dirname(join(target, to)), { recursive: true })
      // Some hosts answer a passing fault with an error curl would not retry. The digest is checked below.
      runToolSync('curl', ['-fsSL', '--retry', '6', '--retry-all-errors', '-o', join(target, to), url])
      if (hash(readFileSync(join(target, to))) !== sha256) throw new Error('Wrong source digest')
    }
    if (module.env) writeFileSync(join(target, 'build.env'), module.env)
    if (module.npm) npm(join(target, module.npm))
    if (module.wheels) wheels(target, module.wheels)
  }
  for (const file of ['address.mjs', 'announced.mjs', 'lookup.mjs']) copy(root, '__platforms/linux/terminal/' + file, join(out, 'station', file))
  copy(root, '__platforms/linux/host/dayside-device.py', join(out, 'dayside-device.py'))
  const files = Object.fromEntries([...walk(out)].map(file => [file, hash(readFileSync(join(out, file)))]))
  writeFileSync(join(out, 'selection.json'), JSON.stringify({
    schema: 1, target: m.target, modules: m.modules.map(({ id }) => id), ...host, files }))
}

function inspectArtifact(path) {
  const bytes = readFileSync(path)
  checkArtifact(bytes)
  const dir = mkdtempSync(join(dirname(path), '.inspect-'))
  try {
    runToolSync('tar', ['-xf', path, '-C', dir])
    const { target, modules, units, userUnits, files } = JSON.parse(readFileSync(join(dir, 'selection.json'), 'utf8'))
    const found = [...walk(dir)].filter(file => file !== 'selection.json')
    if (found.length !== Object.keys(files).length) throw new Error('Unexpected package contents')
    for (const file of found) if (hash(readFileSync(join(dir, file))) !== files[file]) throw new Error('Invalid packaged file')
    const all = [...units, ...userUnits]
    if (all.some(unit => !Object.hasOwn(files, 'units/' + unit))
      || found.filter(file => file.startsWith('units/')).length !== all.length) throw new Error('Packaged units differ')
    return { path, target, modules, digest: hash(bytes) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function linuxAdapter(root) {
  return {
    forRoot: linuxAdapter,
    toolchain: 'linux-' + runtime.arch + '-py' + runtime.python + '-node' + runtime.node + '-1',
    validate(m) {
      try {
        const { modules } = compose(m, root)
        for (const { dir, owner, units, userUnits, wheels: requirements, prepare, copy: sources } of modules) {
          for (const file of [...units, ...userUnits, requirements, prepare].filter(Boolean)) checkedEntry(root, dir + '/' + file)
          for (const from of Object.values(sources)) if (!existsSync(join(root, owner, from))) throw new Error()
        }
        return []
      } catch {
        return ['Invalid Linux selection or inputs']
      }
    },
    generate: (m, dir) => generate(m, dir, root),
    compile(dir) {
      const path = join(dir, 'device.tar')
      // Leave macOS attributes and the builder's account out of the package.
      const asRoot = process.platform === 'darwin' ? ['--uid', '0', '--gid', '0'] : ['--owner=0', '--group=0', '--numeric-owner']
      runToolSync('tar', [...asRoot, '--no-xattrs', '-cf', path, '-C', join(dir, 'release'), '.'],
        { env: { ...process.env, COPYFILE_DISABLE: '1' } })
      return path
    },
    inspectArtifact,
    // The name the host gives the installed release (dayside-device.py).
    releaseId: ({ digest }) => digest.slice(0, 16),
    install() { throw new Error('Copy the package to the host and run dayside-device.py install') },
    logs() { throw new Error('Use journalctl on the host') },
  }
}

export const linux = linuxAdapter(repo)
