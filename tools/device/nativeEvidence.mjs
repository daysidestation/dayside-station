// Optional offline audit. Runs only on request and only against local toolchains.
// Gradle evaluates build scripts, so this is separate from the static index gate.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import AdmZip from 'adm-zip'
import { firmwareProvider, hostProvider, generatedAndroid } from './dependencies.mjs'
import { inventory, projectFor, projectInputs } from './inventory.mjs'
import { fixedManifest, observe } from './parity.mjs'
import { publicHeader } from '../../tests/_fixtures/device/publicFirmware.mjs'
import { writeFixedAndroid } from '../../tests/_fixtures/device/fixedAndroid.mjs'

function indexJars() {
  const cache = new Map()
  return jar => {
    if (cache.has(jar)) return cache.get(jar)
    const names = new Set()
    for (const { entryName } of new AdmZip(jar).getEntries()) {
      if (!entryName.endsWith('.class')) continue
      const name = entryName.slice(0, -6).replaceAll('/', '.')
      names.add(name.replaceAll('$', '.'))
      names.add(name.slice(0, name.lastIndexOf('.')) + '.*')
    }
    if (names.has('org.junit.Assert')) {
      const members = execFileSync(join(process.env.JAVA_HOME, 'bin/javap'),
        ['-public', '-classpath', jar, 'org.junit.Assert'], { encoding: 'utf8' })
      for (const [, member] of members.matchAll(/public static .*? (\w+)\(/g)) {
        names.add('org.junit.Assert.' + member)
        names.add('org.junit.Assert.*')
      }
    }
    cache.set(jar, names)
    return names
  }
}

function compilerHeaders() {
  const output = execFileSync('sh', ['-c', 'c++ -E -x c++ -v - 2>&1'], { input: '', encoding: 'utf8' })
  return output.split('#include <...> search starts here:')[1].split('End of search list.')[0]
    .trim().split('\n').map(s => s.trim())
}

export function arduinoHeaders(chip, packages = join(homedir(), '.platformio/packages')) {
  const target = chip === 'esp32c3' ? 'riscv32-esp' : 'xtensa-' + chip
  const triple = target + '-elf'
  const name = 'toolchain-' + target
  const version = '8.4.0+2021r2-patch5'
  const root = join(packages, name)
  const metadata = file => existsSync(file) && JSON.parse(readFileSync(file, 'utf8'))
  const compiler = metadata(join(root, 'package.json'))
  const include = join(root, triple, 'include')
  const paths = [join(root, 'lib/gcc', triple, '8.4.0/include'), include, join(include, 'c++/8.4.0')]
  const binary = statSync(join(root, 'bin', triple + '-g++'), {throwIfNoEntry:false})
  const result = { provider:name + '@' + version, compiler:[], framework:[] }
  if (compiler.name === name && compiler.version === version && binary?.isFile() &&
      (binary.mode & 0o111) && paths.every(path => statSync(path, {throwIfNoEntry:false})?.isDirectory()))
    result.compiler = paths

  const framework = join(packages, 'framework-arduinoespressif32')
  const sdk = join(framework, 'tools/sdk', chip, 'include')
  const libraries = join(framework, 'libraries')
  const platform = metadata(join(packages, '../platforms/espressif32/platform.json'))
  if (platform.version === '6.5.0' && metadata(join(framework, 'package.json')).version === '3.20014.231204'
      && existsSync(sdk) && existsSync(libraries)) {
    result.framework = [join(framework, 'cores/esp32'),
      ...readdirSync(libraries).map(name => join(libraries, name, 'src')),
      join(sdk, 'mbedtls/mbedtls/include'), ...readdirSync(sdk).map(name => join(sdk, name, 'include'))]
  }
  return result
}

export function compileEvidence() {
  const tasks = new Map()
  return {
    add(source, jars) {
      if (!tasks.has(source)) tasks.set(source, [])
      tasks.get(source).push(jars)
    },
    has(source, symbol) {
      return tasks.get(source)?.every(jars => jars.some(names => names.has(symbol))) ?? false
    },
  }
}

export function headerExists(paths, spec) {
  return paths.some(dir => statSync(join(dir, spec), {throwIfNoEntry:false})?.isFile())
}

function metadataChip(board) {
  const file = join(homedir(), '.platformio/platforms/espressif32/boards', board + '.json')
  if (!existsSync(file)) return
  const chip = JSON.parse(readFileSync(file, 'utf8')).build?.mcu
  if (['esp32', 'esp32c3', 'esp32s3'].includes(chip)) return chip
}

export function nativeEvidence(files) {
  const boards = inventory(files.keys())
  const dayside = boards.find(b => b.fixed?.platform === 'android' && b.fixed.entries)
  // Dynamic Gradle and PlatformIO recipes have been reviewed only at the
  // fixed source fingerprints. Any drift invalidates this evidence.
  const verified = new Set(), generated = new Set()
  for (const board of boards.filter(b => b === dayside || b.config)) {
    const paths = projectInputs(board, files.keys())
    execFileSync('git', ['diff', '--quiet', '--', ...paths])
    const inputs = new Map(paths
      .map(f => [f, readFileSync(f)]))
    const snapshot = observe(board, inputs)
    if (snapshot.source === board.baseline.source && snapshot.recipe === board.baseline.recipe) {
      verified.add(board)
      if (board.config && publicHeader(inputs, board)) generated.add(board)
    }
  }
  const projects = new Set(), classpaths = compileEvidence()
  const jars = indexJars()
  const jdk = execFileSync(join(process.env.JAVA_HOME, 'bin/jimage'),
    ['list', join(process.env.JAVA_HOME, 'lib/modules')], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
  const java = new Set([...jdk.matchAll(/^\s+((?:java|javax|org\/w3c)\/[\w/]+)\.class$/gm)]
    .map(m => m[1].replaceAll('/', '.')))
  const kotlin = new Map()
  const fixture = mkdtempSync(join(tmpdir(), 'public-android-'))
  try {
    for (const variant of dayside?.variants ?? []) {
      const directory = mkdtempSync(join(fixture, 'registration-'))
      writeFixedAndroid(directory, fixedManifest(dayside, variant, files), 'org.example.' + variant)
      renameSync(join(directory, variant + '.yml'), join(fixture, variant + '.yml'))
    }
    const roots = [...files.keys()].filter(f => f.endsWith('/settings.gradle') &&
      boards.some(b => b.destination.startsWith('__platforms/android') && f.startsWith(b.destination + '/'))).map(dirname)
    if (dayside) roots.push(dayside.destination + '/buildSrc')
    const wrapper = roots.find(root => root.endsWith('/audio-bridge/app')) + '/gradlew'
    for (const root of roots) {
      execFileSync('git', ['diff', '--quiet', '--', root])
      const own = (root === dayside?.destination + '/buildSrc' ? [dirname(root)] : [root]).map(dir => dir + '/gradlew').find(f => files.has(f))
      const output = execFileSync('bash', [own ?? wrapper, '-p', root, '-PsubscriberProbe', '--offline', '-q', '-I',
        resolve('tools/device/classpath.gradle'), 'deviceClasspathEvidence'], {
        encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
        env: { ...process.env, DAYSIDE_ANDROID_DEVICES: fixture, DAYSIDE_ANDROID_TOKENS: '' },
      })
      for (const line of output.split('\n')) {
        if (line.startsWith('DEVICE_PROJECT ') && root === dayside?.destination) projects.add(line.slice(15))
        if (!line.startsWith('DEVICE_JARS ')) continue
        const [project, task, paths, sources, dependencies] = JSON.parse(line.slice(12))
        const names = paths.map(jars)
        if (task.endsWith('Java')) names.push(java)
        if (task.endsWith('Kotlin')) {
          for (const path of paths) {
            if (!kotlin.has(path)) kotlin.set(path, new Set())
            names.push(kotlin.get(path))
          }
        }
        if (verified.has(dayside) && root === dayside.destination) {
          names.push({ has: spec => generatedAndroid(project, dependencies, spec) })
        }
        for (const path of sources) classpaths.add(path, names)
      }
    }
  } finally {
    rmSync(fixture, { recursive: true, force: true })
  }
  if (kotlin.size) {
    const cache = join(process.env.GRADLE_USER_HOME || join(homedir(), '.gradle'), 'caches/modules-2/files-2.1')
    const compiler = [
      ['kotlin-compiler-embeddable', '79346ed53db48b18312a472602eb5c057070c54d'],
      ['kotlin-stdlib', '618b539767b4899b4660a83006e052b63f1db551'],
    ].map(([artifact, hash]) => join(cache, 'org.jetbrains.kotlin', artifact, '2.0.21', hash, artifact + '-2.0.21.jar'))
    if (!compiler.every(existsSync)) throw Error('Missing pinned Kotlin compiler or standard library')
    const helper = 'tools/device/KotlinExports.java'
    const exports = execFileSync(join(process.env.JAVA_HOME, 'bin/java'),
      ['-cp', compiler.join(':'), helper, ...kotlin.keys()], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
    const sets = [...kotlin.values()]
    for (const [, index, symbol] of exports.matchAll(/^(\d+) (.+)$/gm)) sets[index].add(symbol)
    classpaths.add(resolve(helper), [java, ...compiler.map(jars)])
  }
  const host = compilerHeaders()
  const sdk = process.platform === 'darwin' && execFileSync('xcrun', ['--show-sdk-path'], {encoding:'utf8'}).trim()
  const ndk = files.get(dayside?.destination + '/build.gradle')?.match(/ext.ndkVersion = '([\d.]+)'/)?.[1]
  const sysroot = join(process.env.ANDROID_HOME, 'ndk', ndk || '', 'toolchains/llvm/prebuilt/darwin-x86_64/sysroot/usr/include')
  const utf8 = /public static final java.nio.charset.Charset UTF_8;/.test(
    execFileSync(join(process.env.JAVA_HOME, 'bin/javap'), ['-public','java.nio.charset.StandardCharsets'], {encoding:'utf8'}))
  const oboe = join(homedir(), '.gradle/caches/modules-2/files-2.1/com.google.oboe/oboe/1.8.1/88314a556c92a2b6c4ce9fd5c7a9179664204d8f/oboe-1.8.1.aar')
  const availability = []
  const chips = new Map()
  const byRecipe = new Map()
  for (const board of verified) {
    if (!board.config) continue
    for (const [variant, recipe] of Object.entries(board.variants)) {
      if (recipe.framework !== 'arduino') continue
      const chip = metadataChip(recipe.board)
      if (!chip) continue
      if (!chips.has(chip)) chips.set(chip, arduinoHeaders(chip))
      const {compiler, framework, provider} = chips.get(chip)
      if (!compiler.length) availability.push({ file:board.config, board:recipe.board, variants:[variant], provider })
      byRecipe.set(recipe, [...compiler, ...framework])
    }
  }
  return {
    availability,
    generatedConfig(file) {
      return [...generated].some(board => Object.entries(board.fixed.moves)
        .some(([key, path]) => key.startsWith('firmware/src/') && path === file))
    },
    externalNative(file, kind, spec) {
      if (kind === 'swift' && sdk && /^\w+$/.test(spec))
        return existsSync(join(sdk, 'usr/lib/swift', spec + '.swiftmodule')) ||
          existsSync(join(sdk, 'System/Library/Frameworks', spec + '.framework/Modules/module.modulemap'))
      if (kind === 'rootFile') return verified.has(dayside) &&
        file === dayside.destination + '/capabilities/synth/shell/build.gradle' && spec === 'local.properties'
      if (kind === 'jvm') {
        if (spec === 'java.nio.charset.StandardCharsets.UTF_8')
          return classpaths.has(resolve(file), 'java.nio.charset.StandardCharsets') && utf8
        return classpaths.has(resolve(file), spec)
      }
      if (kind !== 'include' || !/^[\w.-]+(?:\/[\w.-]+)*$/.test(spec) || spec.includes('..')) return false
      if (ndk && file.startsWith(dayside.destination + '/capabilities/synth/shell/src/main/cpp/')) {
        if (verified.has(dayside) && spec === 'sfizz.hpp') {
          const dir = process.env.DAYSIDE_SFIZZ_DIR
          return !!dir && headerExists([dir], 'CMakeLists.txt') && headerExists([join(dir, 'src')], spec)
        }
        if (verified.has(dayside) && spec === 'oboe/Oboe.h')
          return existsSync(oboe) && !!new AdmZip(oboe).getEntry('prefab/modules/oboe/include/' + spec)
        return headerExists([sysroot, join(sysroot, 'c++/v1')], spec)
      }
      if (file === '__platforms/esp32/capabilities/NamedCodes.h') {
        return ['ir-blaster', 'rf-blaster'].every(name => {
          const target = boards.find(b => b.destination === '__platforms/esp32/targets/' + name)
          return verified.has(target) && Object.values(target.variants).every(r =>
            r.platform === 'espressif32@6.5.0' && headerExists(byRecipe.get(r) ?? [], spec))
        })
      }
      const board = boards.find(b => b.config && projectFor(file)?.destination === b.destination)
      const recipe = board && Object.values(board.variants).filter(r => r.platform !== 'native')
      const contract = (verified.has(board) && firmwareProvider(board, file, spec)) || hostProvider(files, file, spec)
      if (contract) {
        const missing = contract.variants.filter(variant => {
          if (contract.path) return !headerExists([join(board.destination, 'firmware')], contract.path)
          if (!contract.library) return true // External build or emulator source tree
          const root = join(board.destination, 'firmware/.pio/libdeps', variant, contract.library)
          return !headerExists([root, join(root, 'src')], spec)
        })
        if (missing.length) availability.push({ file, spec, provider:contract.provider, variants:missing })
        return true
      }
      if (verified.has(board) && (/\/firmware\/(src|include)\//.test(file) ||
          Object.entries(board.fixed.moves).some(([key,path]) => /^firmware\/(src|include)\//.test(key) && path === file)))
        return recipe.length > 0 && recipe.every(r =>
          (r.platform === 'espressif32@6.5.0' || (r.platform === 'espressif32' && r.board === 'seeed_xiao_esp32s3')) &&
          headerExists(byRecipe.get(r) ?? [], spec))
      return /\/(?:tools|test|tests)\//.test(file) && headerExists(host, spec)
    },
    gradleProjects(file, statement) {
      if (!verified.has(dayside) || !file.startsWith(dayside.destination + '/')) return
      const path = file.slice(dayside.destination.length + 1)
      const caps = [...projects].filter(p => /^:capabilities:[\w-]+:(shell|payload)$/.test(p))
      if (path === 'settings.gradle' && [
        'include ":capabilities:${name}:${match.group(2)}"',
        'if (new File(dir, "${half}/build.gradle").exists()) include ":capabilities:${dir.name}:${half}"',
      ].includes(statement)) return caps
      if (path === 'shell/build.gradle' && statement === 'if (catalog.capability(name).hasShell) add("${d.id}Implementation", project(":capabilities:${name}:shell"))')
        return caps.filter(p => p.endsWith(':shell'))
      if (path === 'payload/build.gradle' && statement === 'add("${d.id}Implementation", project(":capabilities:${name}:payload"))')
        return caps.filter(p => p.endsWith(':payload'))
      if (path === 'gradle/payload-dex.gradle' && statement === 'def javac = project(path).tasks.named("compile${variant.capitalize()}JavaWithJavac").get()')
        return [...projects].filter(p => p === ':core' || p.endsWith(':payload'))
    },
  }
}
