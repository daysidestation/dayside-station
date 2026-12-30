import { expect, it } from 'vitest'
import { classify, deviceReport } from '../../../tools/device/boundaries.mjs'

const from = '__platforms/android/shell/Main.java'
const to = '__app_modules/learning/piano/android/Keys.java'
it('classify dependency edges', () => {
  expect(classify({from, to, kind:'import', generated:false})).toBe('deny')
})

it('enforces published portable contracts, same-owner isolation and reverse boundaries', () => {
  const native = '__app_modules/learning/piano/android/Activity.kt'
  const edge = to => classify({from:native, to, kind:'import'})
  expect(edge('__capabilities/learning/portable/registry.mjs')).toBe('allow')
  expect(edge('__capabilities/learning/portable/private.mjs')).toBe('deny')
  expect(edge('__app_modules/learning/piano/server/public.mjs')).toBe('deny')
  expect(edge('__backend/src/0_system/config/index.mjs')).toBe('deny')
  expect(edge(to)).toBe('allow')
  expect(edge(null)).toBe('review')
  for (const path of ['frontend/src/App.jsx', '__backend/src/app.mjs', '__app_modules/learning/piano/browser/index.js'])
    expect(classify({from:path, to, kind:'import'})).toBe('deny')
  expect(classify({from:'tests/integration/device.mjs', to:'tests/_fixtures/device/api.json', kind:'read'})).toBe('allow')
})

it.each(['__app_modules/household/share/chromium', '__platforms/chromium'])('follows dynamic imports, aliases and source reads in %s', root => {
  const path = root + '/worker.js'
  const files = new Map([
    [path, `// import '#backend/app.mjs'
      export * from '#backend/app.mjs'
      import(\`@app/private\`)
      import(key)
      readFileSync(new URL('${'../'.repeat(root.split('/').length)}__backend/app.mjs', import.meta.url))
      /* require('../../__backend/app.mjs') */
    `],
    ['__backend/app.mjs', ''],
    ['__app_modules/learning/piano/server/private.js', ''],
  ])
  const opts = {imports:{'#backend/*':'./__backend/*'}, aliases:new Map([['@app', process.cwd() + '/__app_modules/learning/piano/server']])}
  const edges = deviceReport(files, opts)
  expect(edges.map(e => e.decision)).toEqual(['deny','deny','review','deny'])
  expect(edges[3].to).toBe('__backend/app.mjs')
  expect(deviceReport(files, {...opts, layout:'projected'})[0].from).toBe(path)
})

it('verifies selected generated JVM bindings against exact output and rejects edits', () => {
  const output = 'import org.piano.Keys;'
  const file = '__platforms/android/generated/Bindings.java'
  const files = new Map([[file,output],[to,'package org.piano;']])
  const verifyGenerated = ({file:path, text, target}) => path === file && text === output && target === to
  expect(deviceReport(files)[0].decision).toBe('deny')
  expect(deviceReport(files,{verifyGenerated})[0].decision).toBe('allow')
  files.set(file, output + ' // edited')
  expect(deviceReport(files,{verifyGenerated})[0].decision).toBe('deny')
})

it('resolves Gradle projects, SwiftPM package paths and local firmware headers', () => {
  const files = new Map([
    ['settings.gradle',''],
    ['__platforms/android/build.gradle', `project(':__app_modules:learning:piano:android') // project(':missing')`],
    [to,''],
    ['__platforms/macos/Package.swift', '.package(path: "../../__app_modules/learning/piano/macos")'],
    ['__app_modules/learning/piano/macos/Package.swift',''],
    ['__platforms/esp32/main.cpp', '#include "local.h"\n/* #include "missing.h" */\n#include "../../__app_modules/learning/piano/esp32/key.h"'],
    ['__platforms/esp32/local.h',''],
    ['__app_modules/learning/piano/esp32/key.h',''],
  ])
  expect(deviceReport(files).map(e => e.decision)).toEqual(['deny','deny','allow','deny'])
})

it('separates process invocation and stale paths from executable dependencies', () => {
  const root = '__app_modules/wellness/fitness'
  const target = root + '/services/fitness-controller/src/ble.mjs'
  const files = new Map([
    [root + '/server/test.mjs', `readFileSync(new URL('../services/fitness-controller/src/ble.mjs', import.meta.url))
      spawn('node', ['../services/fitness-controller/src/ble.mjs'])
      path.join(process.cwd(), '__app_modules/wellness/fitness/services/fitness-controller/simulation.mjs')
    `],
    [target,''],
    ['tests/integration/device.mjs', `import '#fixtures/device/api.mjs'`],
    ['tests/_fixtures/device/api.mjs',''],
  ])
  const edges = deviceReport(files, {imports:{'#fixtures/*':'./tests/_fixtures/*'}})
  expect(edges.map(e => [e.kind,e.decision])).toEqual([['read','deny'],['process','review'],['path','review']])
})

it('reports unresolved imports and parse failures even from host code', () => {
  const files = new Map([
    [from, 'import org.piano.Keys;'],
    ['__platforms/android/shell/Other.java', 'package org.piano;'],
    ['frontend/app.js', "import '#unknown/device'; import './missing'; import(moduleName); import 'unknown-device'; import 'node:fs'"],
    ['__backend/broken.js', 'import {'],
  ])
  expect(deviceReport(files).map(e => [e.kind,e.decision])).toEqual([
    ['jvm','review'], ...Array(4).fill(['import','review']), ['parse','review'],
  ])
})

it('requires review for computed Gradle, SwiftPM and preprocessor dependencies', () => {
  const files = new Map([
    ['__platforms/android/settings.gradle', 'include projectName\ninclude(":shell", selectedModule)'],
    ['__platforms/android/shell/build.gradle', ''],
    ['__platforms/macos/Package.swift', '.package(path: sourceRoot)'],
    ['__platforms/esp32/main.cpp', '#include DEVICE_HEADER'],
  ])
  expect(deviceReport(files).filter(e => e.decision === 'review').map(e => e.kind))
    .toEqual(['gradle','gradle','swiftpm','include'])
})

it('never chooses an ambiguous Swift module by discovery order', () => {
  const files = [
    ['__platforms/macos/Main.swift','import Keys'],
    ['__platforms/macos/Sources/Keys/Key.swift',''],
    ['__app_modules/learning/piano/macos/Sources/Keys/Key.swift',''],
  ]
  for (const order of [files, [...files].reverse()])
    expect(deviceReport(new Map(order)).map(e => e.decision)).toEqual(['review'])
})

it.each([['build.gradle', ':'], ['build.gradle.kts', '=']])('checks named Gradle project paths in %s', (build, separator) => {
  const root = '__platforms/android'
  const files = new Map([
    [root + '/settings.gradle', ''],
    [root + '/shell/' + build, `implementation(project(path ${separator} selectedModule))
      implementation(project(path ${separator} ":core"))`],
    [root + '/core/' + build, ''],
  ])
  expect(deviceReport(files).map(e => [e.kind,e.decision])).toEqual([['gradle','review'],['gradle','allow']])
})

it('restricts School host composition to calculator pack and relay host tools', () => {
  const school = '__app_modules/learning/school'
  const ti = school + '/services/ti86-app'
  const relay = '__platforms/esp32/targets/ticalc-relay/firmware'
  const host = school + '/cli/ti86-host.mjs'
  const check = (from, to) => classify({from, to, kind:'import'})
  for (const file of [ti + '/tools/pack.mjs', relay + '/tools/run.mjs']) {
    expect(check(file, host)).toBe('allow')
    expect(check(file, school + '/server/private.mjs')).toBe('deny')
    expect(check(file, '__backend/src/secret.mjs')).toBe('deny')
  }
  for (const file of [ti + '/src/pack.mjs', relay + '/src/run.mjs', relay + '/tools/run.cpp',
    '__platforms/esp32/targets/other/firmware/tools/run.mjs']) {
    expect(check(file, host)).toBe('deny')
    expect(check(file, ti + '/tools/pack.mjs')).toBe('deny')
  }
  expect(check('tools/cli/ti86.cli.mjs', ti + '/ti86.cli.mjs')).toBe('allow')
  expect(check('tools/cli/ti86.cli.mjs', ti + '/tools/pack.mjs')).toBe('deny')
  expect(classify({ from: relay + '/src/main.cpp', to: relay + '/tools/run.mjs', kind: 'include' })).toBe('deny')
  expect(check('frontend/src/app.js', ti + '/ti86.cli.mjs')).toBe('deny')
})

it('uses external evidence only for specific literal dependencies and never for local ambiguity', () => {
  const files = new Map([
    [from, 'import android.os.Bundle;\nimport android.os.Absent;'],
    ['__platforms/esp32/main.cpp', '#include <stdio.h>\n#include HEADER\n#include "local.h"\n#include <missing.h>'],
    ['__platforms/esp32/a/local.h',''], ['__platforms/esp32/b/local.h',''],
  ])
  const externalNative = (file, kind, spec) => ['stdio.h','android.os.Bundle','local.h',undefined].includes(spec)
  expect(deviceReport(files, { externalNative }).map(e => e.line)).toEqual([2,2,3,4])
})

it('projects board exceptions and checks both wrapper bytes and driver path', () => {
  const root = '__platforms/esp32/targets/ir-blaster/firmware/src/'
  const file = root + 'main.cpp'
  const code = '// Generated by tools/device/firmwareEntry.mjs from the fixed registration.\n#include "InfraredCommands.h"\n\nvoid setup() { ownerSetup(); }\nvoid loop() { ownerLoop(); }\n'
  const files = new Map([[file,code],['__capabilities/home-control/esp32/ir/InfraredCommands.h','#include "InfraredSender.h"\n#include "Private.h"'],
    [root+'InfraredSender.h',''],[root+'Private.h','']])
  const report = () => deviceReport(files,{layout:'projected'})
  expect(report()[0].to).toBe('__capabilities/home-control/esp32/ir/InfraredCommands.h')
  expect(report().map(e=>e.decision)).toEqual(['allow','allow','deny'])
  files.set(file,code+'// edit')
  expect(report()[0].decision).toBe('deny')
})

it('keeps computed and missing code references visible while separating runtime data', () => {
  const files = new Map([['__platforms/chromium/tool.js', `readFileSync(path.join(options.dir, 'state.json'))
    readFileSync(path.join(root, 'missing.js'))
    readFileSync(new URL('./missing.js',import.meta.url))
    import(unknown)`]])
  expect(deviceReport(files).map(e=>e.scope)).toEqual(['data','dependency','dependency','dependency'])
})

it('does not resolve a production include against another board or a test shim', () => {
  const files = new Map([
    ['__platforms/esp32/targets/kitchen-relay/firmware/src/Foo.h', '#include <Arduino.h>\n#include "Missing.h"'],
    ['__platforms/esp32/targets/kitchen-relay/firmware/test/host/Arduino.h', ''],
    ['__platforms/esp32/targets/ir-blaster/firmware/src/Missing.h', ''],
  ])
  expect(deviceReport(files).map(e => e.decision)).toEqual(['review','review'])
})

it('tracks CLI entries and JSON consumption without exempting source reads or arbitrary processes', () => {
  const files = new Map([
    ['tests/unit/device/commands.test.mjs', `spawnSync(process.execPath, ['tools/cli/simulation.mjs'])
      spawnSync(process.execPath, ['__app_modules/learning/piano/services/piano/private.mjs'])
      JSON.parse(readFileSync(options.report))
      JSON.parse(readFileSync(path.join(dir, 'script.js')))
      readFileSync(path.join(dir, 'mystery'))`],
    ['tools/cli/simulation.mjs',''],
  ])
  expect(deviceReport(files).map(e => [e.scope,e.decision])).toEqual([
    ['dependency','allow'],['dependency','review'],['data','review'],['dependency','review'],['dependency','review'],
  ])
})

it('resolves const file URL paths without guessing shadowed or variable targets', () => {
  const files = new Map([
    ['__platforms/chromium/tool.mjs', `const here = dirname(fileURLToPath(import.meta.url))
      const entry = join(here, 'entry.js')
      spawnSync(process.execPath, [entry])
      function other(entry) { spawnSync(process.execPath, [entry]) }
      const local = './entry.js'
      import(local)
      readFileSync(join(here, '../../__backend/source.mjs'))`],
    ['__platforms/chromium/entry.js',''],['__backend/source.mjs',''],
  ])
  expect(deviceReport(files).map(e=>e.decision)).toEqual(['allow','review','allow','deny'])
})

it('rejects removed wrapper wiring and driver names borrowed from a different board', () => {
  const root = '__platforms/esp32/targets/ir-blaster/firmware/src/'
  const files = new Map([[root+'main.cpp','void setup() {}'],['__capabilities/home-control/esp32/ir/InfraredCommands.h','#include "MatSensor.h"'],
    [root+'MatSensor.h','']])
  expect(deviceReport(files).map(e=>e.decision)).toEqual(['deny','deny'])
})

it('never substitutes a directory or another file extension for a missing code target', () => {
  const files = new Map([['__platforms/chromium/tool.js', "import './gone.js'; import './bare'"],
    ['__platforms/chromium/gone.js.mjs',''], ['__platforms/chromium/bare/data.json','']])
  expect(deviceReport(files).map(e=>e.decision)).toEqual(['review','review'])
})

it('requires generated board configuration even if an SDK contains a file called config.h', () => {
  const files = new Map([['__platforms/esp32/targets/ir-blaster/firmware/src/Foo.h',
    '#include "config.h"\n#include <stdio.h>\n#include HEADER\n#include "stdio.h" MACRO']])
  const externalNative = () => true
  expect(deviceReport(files, {externalNative}).map(e=>e.line)).toEqual([1,3,4])
})

it('keeps interpreter scripts and unknown process arguments blocking', () => {
  const files = new Map([['tools/task.mjs', `spawnSync('bash', ['__platforms/missing.sh'])
    spawnSync('/bin/sh', [input])
    execFileSync('python3', ['missing.py'])
    spawnSync('bash', ['-c', expression])
    spawnSync('node', args)
    spawnSync('bash', ['__platforms/esp32/targets/ir-blaster/run.sh'])`],
    ['__platforms/esp32/targets/ir-blaster/run.sh','']])
  const edges = deviceReport(files)
  expect(edges.map(e=>e.scope)).toEqual(Array(6).fill('dependency'))
  expect(edges[0].spec).toBe('__platforms/missing.sh')
  expect(edges[5].to).toBe('__platforms/esp32/targets/ir-blaster/run.sh')
})

it('retains computed Gradle files, including concatenation and interpolation', () => {
  const files = new Map([['__platforms/android/build.gradle', `rootProject.file(variable)
    file(source)
    rootProject.file("base" + name)
    apply from: variable
    apply from: rootProject.file('base')
    file("base$variant")`], ['__platforms/android/base',''], ['__platforms/android/settings.gradle','']])
  expect(deviceReport(files).sort((a,b)=>a.line-b.line).map(e=>e.decision)).toEqual(['review','review','review','review','allow','review'])
})

it('requires a symbol in each compile task sharing a source', async () => {
  const { compileEvidence } = await import('../../../tools/device/nativeEvidence.mjs')
  for (const reverse of [true,false]) {
    const evidence = compileEvidence()
    const tasks = [[new Set(['Shared'])],[new Set(['Shared','DebugOnly'])]]
    for (const jars of reverse ? tasks.reverse() : tasks) evidence.add('source', jars)
    expect(evidence.has('source','Shared')).toBe(true)
    expect(evidence.has('source','DebugOnly')).toBe(false)
    expect(evidence.has('missing','Shared')).toBe(false)
  }
})

it('requires regular headers in SDK search paths', async () => {
  const { headerExists } = await import('../../../tools/device/nativeEvidence.mjs')
  expect(headerExists(['tools'], 'device')).toBe(false)
  expect(headerExists(['tools'], 'device/boundaries.mjs')).toBe(true)
})

it('checks a repository interpreter independently from its known script', () => {
  const files = new Map([['tools/task.mjs', "spawnSync('__platforms/missing/bash', ['known-script.sh'])"],
    ['tools/known-script.sh','']])
  expect(deviceReport(files)).toMatchObject([
    {kind:'process', spec:'__platforms/missing/bash', scope:'dependency', decision:'review'},
  ])
  files.set('tools/task.mjs', "spawnSync('/repo/__platforms/missing/node', ['known-script.sh'])")
  expect(deviceReport(files, {projectRoot:'/repo'})[0].spec).toBe('__platforms/missing/node')
  files.set('tools/task.mjs', "spawnSync('./bin/python3', ['unknown.py'])")
  expect(deviceReport(files).map(e => e.spec)).toEqual(['./bin/python3','unknown.py'])
})

it('limits cross-artifact contract reads to the paired consumer, resource and operation', () => {
  const from = '__backend/src/1_adapters/devices/OrderedLockdownWire.test.mjs'
  const to = '__capabilities/lockdown/android/lockdown/payload/src/test/resources/ordered-lockdown.json'
  expect(classify({ from, to, kind: 'read' })).toBe('allow')
  expect(classify({ from, to, kind: 'import' })).toBe('deny')
  expect(classify({ from: from.replace('.test', ''), to, kind: 'read' })).toBe('deny')
  expect(classify({ from, to: to + '.other', kind: 'read' })).toBe('deny')
})

it('lets an Android feature use the platform modules and only its listed neighbours', () => {
  const feature = name => '__capabilities/' + name + '/android/' + name + '/shell/'
  const from = feature('car-actions') + 'src/main/java/Car.java'
  const decide = (to, source = from, kind = 'jvm') => classify({ from: source, to, kind })
  expect(decide('__platforms/android/core/src/main/java/Core.java')).toBe('allow')
  expect(decide('__platforms/android/gradle/shell-lib.gradle', from, 'rootFile')).toBe('allow')
  expect(decide(feature('quick-input') + 'src/main/java/Input.java')).toBe('allow')
  expect(decide(feature('media-service') + 'src/main/java/Media.java')).toBe('deny')
  expect(decide(from, feature('quick-input') + 'src/main/java/Input.java')).toBe('deny')
  expect(decide('__platforms/android/shell/src/main/java/Shell.java')).toBe('deny')
  expect(decide('__platforms/android/core/src/main/java/Core.java', from, 'process')).toBe('review')
})

it('lets the Android platform include selected features but never name one', () => {
  const script = '__platforms/android/payload/build.gradle'
  const half = '__capabilities/volume/android/volume/payload'
  const files = new Map([['__platforms/android/settings.gradle', ''], ['__capabilities/volume/android/volume/capability.yml', ''],
    [half + '/build.gradle', ''], [script, 'add("x", project(":capabilities:${name}:payload"))\nadd("x", project(":capabilities:volume:payload"))']])
  const gradleProjects = file => file === script ? [':capabilities:volume:payload'] : undefined
  expect(deviceReport(files, { gradleProjects }).filter(e => e.from === script).map(e => [e.line, e.to, e.decision]))
    .toEqual([[1, half, 'allow'], [2, half, 'deny']])
})

it('only accepts Zoom cases as quick-input test inputs', () => {
  const root = '__platforms/android'
  const file = '__capabilities/quick-input/android/quick-input/shell/build.gradle'
  const cases = '__capabilities/device-dispatch/shared/zoomInviteCases.json'
  const files = new Map([[root + '/settings.gradle', ''], [cases, '[]'], [file,
    `tasks.withType(Test).configureEach {
    inputs.file(rootProject.file('../../${cases}'))
}
apply from: rootProject.file('../../${cases}')`]])
  expect(deviceReport(files).filter(edge => edge.to === cases).map(edge => edge.decision))
    .toEqual(['allow', 'deny'])
})

it.each([['__backend','__platforms/android'], ['__platforms/android','__backend']])('tracks computed crossings from %s to %s', (source, target) => {
  const spec = (source === '__backend' ? '../' : '../../') + target
  const files = new Map([[source + '/app.mjs', `
    const base = '${spec}'
    const file = base + '/entry.mjs'
    import(\`\${base}/entry.mjs\`)
    readFileSync(new URL(file, import.meta.url).pathname)
    const args = [file]
    spawnSync(process.execPath, args)
    import(flag ? file : other)
  `], [target + '/entry.mjs','']])
  expect(deviceReport(files).map(e => [e.kind,e.decision,e.to])).toEqual([
    ['import','deny',target+'/entry.mjs'], ['read','deny',target+'/entry.mjs'],
    ['process','review',target+'/entry.mjs'], ['import','deny',target+'/entry.mjs'], ['import','review',null],
  ])
})

it('follows immutable data consumption while preserving missing source and unknown arguments', () => {
  const files = new Map([['tools/task.mjs', `
    const data = await readFile(input)
    JSON.parse(data)
    const mixed = readFileSync(userPath)
    JSON.parse(mixed)
    eval(mixed)
    JSON.parse(readFileSync('__platforms/x/' + 'missing.js'))
    readFileSync(path.join(options.root, \`\${id}.yaml\`))
    readFileSync(path.join('_extensions', owner, 'missing.json'))
    spawnSync('node', [unknown])
    spawnSync('ffmpeg', args)
  `]])
  expect(deviceReport(files).map(e => e.scope)).toEqual([
    'data','dependency','dependency','data','dependency','dependency','dependency','host',
  ])
})

it('uses indexed links and runner package evidence without concealing device code', () => {
  const files = new Map([['__backend/app.mjs', "import '#shared/x.mjs'"],
    ['__platforms/android/x.mjs',''], ['tools/run.test.mjs', "import 'lib'"]])
  const opts = {backendImports:{'#shared/*':'./shared/*'}, links:new Map([['__backend/shared','../__platforms/android']]),
    testPackages:new Set(['lib']), externalModule:(file,spec)=> file==='frontend/package.json' && spec==='lib'}
  expect(deviceReport(files,opts).map(e=>e.decision)).toEqual(['deny'])
})

it('keeps missing host code and nested device hints blocking, recognizes data tails via bindings', () => {
  const files = new Map([['tools/task.mjs', `
    readFileSync('./missing.mjs')
    const file = join(root, 'results.json')
    readFileSync(file)
    const target = join('_extensions', key, 'config.json')
    JSON.parse(readFileSync(target))
    spawn(flag ? 'node' : 'ffmpeg', ['__platforms/android/task.js'])
  `], ['__platforms/android/task.js','']])
  expect(deviceReport(files).filter(e=>e.kind!=='path').map(e=>[e.scope,e.to])).toEqual([
    ['dependency',null],['data',null],['dependency',null],['dependency','__platforms/android/task.js'],['host',null],
  ])
})

it('limits recipe inspection to the build contract and its actual recipe', () => {
  const from = 'tests/unit/device/build.test.mjs'
  const to = '__capabilities/screen-host/android/webview-host/payload/build.gradle'
  expect(classify({from,to,kind:'read'})).toBe('allow')
  expect(classify({from,to,kind:'import'})).toBe('deny')
  expect(classify({from,to:to+'.js',kind:'read'})).toBe('deny')
})

it('does not infer data from shadowed parsers or ambiguous paths', () => {
  const files = new Map([['tools/task.mjs', `
    function fake(JSON) { return JSON.parse(readFileSync(input)) }
    const dir = flag ? '_extensions' : 'state'
    readFileSync(join(dir, owner, 'manifest.json'))
    const root = '_extensions'
    readFileSync(\`\${root}/\${owner}/manifest.json\`)
    const script = join(root, owner, 'code.mjs')
    JSON.parse(readFileSync(script))
  `]])
  expect(deviceReport(files).filter(e=>e.kind==='read').map(e=>e.scope)).toEqual([
    'dependency','dependency','data','dependency','dependency',
  ])
})

it('enumerates both columns of the real port comparison and keeps unknown rows', async () => {
  const { readFileSync } = await import('node:fs')
  const reader = '__platforms/android/tools/port-check.mjs'
  const manifest = '__platforms/android/tools/port-map.tsv'
  const src = '__backend/Other.java', dest = '__platforms/android/Missing.java'
  const files = new Map([[reader,readFileSync(reader,'utf8')],[manifest,'move\t'+src+'\t'+dest],[src,'']])
  const result = () => deviceReport(files).filter(e=>[21,22].includes(e.line)).map(e=>[e.spec,e.decision])
  expect(result()).toEqual([[src,'deny'],[dest,'review']])
  const other = '__platforms/android/audio-bridge/app/src/Private.java'
  files.set(other, '')
  files.set(manifest, 'move\t'+other+'\t'+dest)
  expect(result()).toEqual([[other,'deny'],[dest,'review']])
  files.set(reader, files.get(reader)+'// changed')
  expect(result()).toEqual([[null,'review'],[null,'review']])
})

it('keeps unresolved source and parsed input branches distinct', () => {
  const edges = deviceReport(new Map([['tools/read.mjs', `
    const p = flag ? join(root, 'private.mjs') : input
    JSON.parse(readFileSync(p))
    const nested = join(root, flag ? 'file.json' : 'private.js')
    JSON.parse(readFileSync(nested))
    const suffix = flag ? root + '.mjs' : input
    JSON.parse(readFileSync(suffix))
  `]]))
  expect(edges.map(e=>e.scope)).toEqual(['dependency','data','data','dependency','dependency','data'])
})

it('follows indexed link chains and fails closed on cycles and unsupported targets', () => {
  const target = '__platforms/android/run.mjs'
  const files = new Map([['tools/read.mjs', "import './one.mjs'; readFileSync('tools/config.json')"],
    ['tools/one.mjs','two.mjs'], ['tools/two.mjs','../'+target], [target,''], ['tools/config.json','config.json']])
  const links = new Map([['tools/one.mjs','two.mjs'], ['tools/two.mjs','../'+target],
    ['tools/config.json','config.json']])
  const run = () => deviceReport(files,{links}).map(e=>[e.scope,e.decision,e.to])
  const unknown = ['dependency','review',null]
  expect(run()).toEqual([['dependency','deny',target],unknown])
  for (const invalid of ['one.mjs','/abs/target','../../outside','missing']) {
    links.set('tools/two.mjs',invalid)
    links.set('tools/config.json',invalid)
    expect(run()).toEqual([unknown,unknown])
  }
})

it('separates runtime IO, local game functions and missing host packages from executable inputs', () => {
  const files = new Map([['tools/run.mjs', `
    import {spawn} from './game.mjs'
    import 'missing-package/subpath'
    import '#missing'
    import './missing.mjs'
    spawn(board, rng)
    readFileSync(options.file)
    readFileSync(join(root, name + '.js'))
    import(moduleName)
  `], ['tools/game.mjs', 'export function spawn(board, rng) { return board }']])
  const scopes = () => deviceReport(files).map(e => [e.kind,e.scope])
  expect(scopes()).toEqual([
    ['import','host'], ['import','dependency'], ['import','dependency'], ['process','host'],
    ['read','host'], ['read','dependency'], ['import','dependency'],
  ])
  files.set('tools/game.mjs', "export { spawn } from 'node:child_process'")
  expect(scopes()).toContainEqual(['process','dependency'])
})

it('keeps computed device reads, wrappers, executable sinks and device-originated reads blocking', () => {
  const files = new Map([['tools/run.mjs', `
    const a = '_ext' + 'ensions'
    const dir = join(a, name)
    readFileSync(normalize(dir))
    function load(input) { return readFileSync(input) }
    load(join(dir, file))
    new Function(readFileSync(input))
  `], ['__platforms/android/test.js','readFileSync(runtime.file)']])
  expect(deviceReport(files).filter(e => e.kind === 'read').map(e=>e.scope)).toEqual(Array(4).fill('dependency'))
})

it('preserves source evidence through wrappers, protects aliases and distinguishes host log files', () => {
  const scopes = text => deviceReport(new Map([['tools/test.mjs',text]])).map(e => e.scope)
  expect(scopes(`const p = join(dir,'run.js'); readFileSync(normalize(p))`)).toEqual(['dependency'])
  expect(scopes(`const p = join(dir,'out.jsonl'); readFileSync(p); readFileSync(join(dir,'task.log'))`)).toEqual(['host','host'])
  expect(scopes(`const p = '_ext'+'ensions'; JSON.parse(readFileSync(join(p,dir,'out.json')))`)).toEqual(['dependency'])
  expect(scopes(`readFileSync(import.meta.dirname + '/missing.js')`)).toEqual(['dependency'])
  expect(scopes(`const js = readFileSync(input); vm.runInContext(js, ctx)`)).toEqual(['dependency'])
  expect(scopes(`spawnSync('magick', args); spawnSync('node', args)`)).toEqual(['host','dependency'])
})

it('resolves an exact script-relative shell forwarder and checks its target', () => {
  const files = new Map([['tools/cli/go.sh', 'exec bash "$(dirname -- "${BASH_SOURCE[0]}")/../../__app_modules/a/b/task.sh" "$@"'],
    ['__app_modules/a/b/task.sh','']])
  expect(deviceReport(files)).toEqual([])
  files.set('tools/cli/go.sh', files.get('tools/cli/go.sh').replace('b/task','b/android/task'))
  files.set('__app_modules/a/b/android/task.sh','')
  expect(deviceReport(files)).toMatchObject([{decision:'review',scope:'dependency',to:'__app_modules/a/b/android/task.sh'}])
})

it('separates stylesheet resolution from dynamic executable imports', () => {
  const resolve = code => deviceReport(new Map([['tools/bundle.mjs',code]])).map(e=>e.scope)
  const style = String.raw`build.onResolve({filter:/\.(scss|css)$/}, args => require.resolve(args.path))`
  expect(resolve(style)).toEqual(['host'])
  expect(resolve(style.replace('scss|css','js'))).toEqual(['dependency'])
  expect(resolve(style.replace('args.path','other.path'))).toEqual(['dependency'])
  expect(resolve(style.replace('require.resolve','import'))).toEqual(['dependency'])
})

it('resolves public URL imports through their static binding and follows device targets', () => {
  const run = target => deviceReport(new Map([['tools/run.mjs', `import url from '../${target}?url'; import(url)`], [target,'']]))
  expect(run('tools/module.js')).toEqual([])
  expect(run('__platforms/android/module.js').map(e=>e.decision)).toEqual(['deny','deny'])
})

it('retains host source loaders and separates unrelated domain services from device roots', () => {
  const scopes = code => deviceReport(new Map([['tools/run.mjs',code]])).filter(e=>e.kind==='read').map(e=>e.scope)
  expect(scopes("import '../domain/services/a.mjs'; readFileSync(input)")).toEqual(['host'])
  expect(scopes("import '../services/a.mjs'; readFileSync(input)")).toEqual(['dependency'])
  expect(scopes("route.fulfill({contentType:'text/javascript',body:readFileSync(input)})")).toEqual(['dependency'])
  expect(scopes("build.onLoad({}, args => readFileSync(args.path))")).toEqual(['dependency'])
  expect(scopes("let file='module.js'; readFileSync(file)")).toEqual(['dependency'])
  expect(scopes("const prefix='_ext'; const root=\`\${prefix}ensions\`; readFileSync(join(root,dir,'data.json'))")).toEqual(['dependency'])
})

it('limits advisory xcrun to the literal SDK path query', () => {
  const files = new Map([['tools/check.mjs', `
    execFileSync('xcrun', ['--show-sdk-path'], {encoding:'utf8'})
    spawnSync('xcrun', ['swift', '__platforms/macos/task.swift'])
    spawn('xcrun', ['--show-sdk-path', ...extra])
    spawn('xcrun', args)
    spawn('xcrun')
    fork('xcrun', ['--show-sdk-path'])
  `]])
  expect(deviceReport(files).map(e=>e.scope)).toEqual(['host', ...Array(5).fill('dependency')])
})

it('keeps executable inputs blocking despite host or data suffixes', () => {
  const files = new Map([['tools/check.mjs', `
    eval(readFileSync(join(root, 'payload.txt'), 'utf8'))
    const input = await readFile(join(dir, 'payload.json'), 'utf8')
    const script = input.trim()
    vm.runInNewContext(script)
    new Function(readFileSync('payload.log'))
    readFileSync(join(dir, 'diagnostics.log'))
    JSON.parse(readFileSync(join(dir, 'data.json')))
  `]])
  expect(deviceReport(files).map(e=>e.scope)).toEqual(['dependency','dependency','dependency','host','data'])
})

it('keeps reads stored on untracked object properties blocking', () => {
  const files = new Map([['tools/check.mjs', `
    async function run(state, key) {
      state.script = await readFile(join(root, 'payload.json'), 'utf8')
      vm.runInNewContext(state.script)
      state[key] = readFileSync(join(root, 'payload.txt')).trim()
      const local = readFileSync(join(root, 'script.json'))
      state.nested.payload = local
      const log = readFileSync(join(root, 'diagnostics.log'))
      console.log(log)
    }
  `]])
  expect(deviceReport(files).map(e=>e.scope)).toEqual(['dependency','dependency','dependency','host'])
})

it('recognizes rotated data without treating scripts, device references or executable consumers as data', () => {
  const edges = deviceReport(new Map([['tools/read.mjs', `
    readFileSync(join(dir,'config.yml.2'))
    readFileSync(join(dir,'tune.mxl'))
    readFileSync(join(dir,'record.v1.bak'))
    eval(readFileSync(join(dir,'record.v1.bak')))
    readFileSync(join('_extensions',dir,'config.yml.2'))
    import(unknown)
    spawn(process.execPath, args)
  `]]))
  expect(edges.filter(e=>e.kind!=='path').map(e=>e.scope)).toEqual(['data','data','data', ...Array(4).fill('dependency')])
})

it('requires the reviewed dispatch table and every implementation, and rejects linked device targets', async () => {
  const {readFileSync} = await import('node:fs')
  const entry = 'tools/cli/_commands.mjs'
  const code = readFileSync(new URL('../../../tools/cli/_commands.mjs',import.meta.url), 'utf8')
  const files = new Map([[entry,code], ...['system','ha','content','memory','finance','concierge','health','packs','connections','device','life']
    .map(name=>['tools/cli/commands/'+name+'.mjs','export default 1'])])
  const run = links => deviceReport(files,{links}).find(e=>e.kind==='import'&&!e.spec).scope
  expect(run()).toBe('host')
  const target = 'tools/cli/commands/system.mjs'
  expect(run(new Map([[target,'../../../__platforms/foo/a.mjs']]))).toBe('dependency')
  files.delete(target)
  expect(run()).toBe('dependency')
  files.set(target,'export default 1')
  files.set(entry,code.replace('!KNOWN_SUBCOMMANDS.includes(name)','false'))
  expect(run()).toBe('dependency')
  files.set(entry,code+"\nimport('../../__platforms/android/x.mjs')")
  files.set('__platforms/android/x.mjs','')
  expect(deviceReport(files).some(e=>e.decision==='deny')).toBe(true)
})

it('distinguishes parsed data updates from escapes into executable code', () => {
  const edges = deviceReport(new Map([['tools/parse.mjs', `
    const doc = JSON.parse(readFileSync('fixture.json'))
    doc.title = 'overridden'
    const {value} = JSON.parse(readFileSync('fixture.json'))
    console.log(value)
    const {payload} = JSON.parse(readFileSync('fixture.json'))
    eval(payload)
    state.data = JSON.parse(readFileSync('fixture.json'))
  `]]))
  expect(edges.map(e=>e.scope)).toEqual(['data','data','dependency','dependency'])
})

it('invalidates reviewed bundler inputs if another implementation matches the load filter', async () => {
  const { readFileSync } = await import('node:fs')
  const file = '__app_modules/learning/piano/browser/PianoKiosk/desk/PianoHomeDesk.layout.test.jsx'
  const code = readFileSync(new URL('../../../__app_modules/learning/piano/browser/PianoKiosk/desk/PianoHomeDesk.layout.test.jsx', import.meta.url), 'utf8')
  const files = new Map([[file, code], ['__app_modules/learning/piano/browser/ui/icons/Icon.jsx', 'export default 1']])
  const scope = () => deviceReport(files).find(e=>e.kind==='read' && e.line===87).scope
  expect(scope()).toBe('host')
  files.set('__platforms/android/ui/icons/Icon.jsx','export default 2')
  expect(scope()).toBe('dependency')
  files.delete('__platforms/android/ui/icons/Icon.jsx')
  files.set(file,code.replace("args.path.endsWith('/ui/icons/Icon.jsx')","true"))
  expect(scope()).toBe('dependency')
})

it('binds the simulation process to its composition caller and projects the verified entry', async () => {
  const { readFileSync } = await import('node:fs')
  const root = '__app_modules/wellness/fitness/'
  const file = root + 'server/adapters/FitnessSimulationProcess.mjs'
  const caller = root + 'server/composition/fitnessApi.mjs'
  const target = root + 'services/fitness-controller/simulation.mjs'
  const adapter = readFileSync(new URL('../../../__app_modules/wellness/fitness/server/adapters/FitnessSimulationProcess.mjs', import.meta.url), 'utf8')
  const api = readFileSync(new URL('../../../__app_modules/wellness/fitness/server/composition/fitnessApi.mjs', import.meta.url), 'utf8')
  const files = new Map([[file, adapter], [caller, api], [target,'export default 1']])
  const run = layout => deviceReport(files,{layout}).find(e=>e.from===file && e.kind==='process')
  expect(run('current')).toMatchObject({to:target, decision:'allow'})
  expect(run('projected')).toMatchObject({to:target, decision:'allow'})
  files.set(caller,api.replace('/simulation.mjs','/secret.mjs'))
  expect(run('current')).toMatchObject({to:null,scope:'dependency'})
  files.set(caller,api)
  files.set(file,adapter.replace("('node', [this.#scriptPath", "('node', ['--import', untrusted, this.#scriptPath"))
  expect(run('current')).toMatchObject({to:null,scope:'dependency'})
})

it('keeps reviewed byte consumers across unrelated edits and checks changes to the consuming function', async () => {
  const { readFileSync } = await import('node:fs')
  const file = '__app_modules/games/emulator/server/adapters/FilesystemEmulatorAssetRepository.mjs'
  const code = readFileSync(new URL('../../../__app_modules/games/emulator/server/adapters/FilesystemEmulatorAssetRepository.mjs', import.meta.url), 'utf8')
  const run = source => deviceReport(new Map([[file,source]])).find(e=>e.evidence?.type==='bytes')
  expect(run(code)).toBeDefined()
  expect(run("const unrelated = 123\n"+code)).toBeDefined()
  expect(run(code.replace('hash.update(chunk)', 'eval(chunk)'))).toBeUndefined()
})

it('checks nested npm scripts and lifecycle hooks on both fitness launches', async () => {
  const { readFileSync } = await import('node:fs')
  const sources = new Map([
    ['tests/_lib/fitness-test-utils.mjs', readFileSync(new URL('../../_lib/fitness-test-utils.mjs', import.meta.url), 'utf8')],
    ['tests/live/flow/fitness/fitness-happy-path.runtime.test.mjs', readFileSync(new URL('../../live/flow/fitness/fitness-happy-path.runtime.test.mjs', import.meta.url), 'utf8')],
    ['package.json',readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')],
    ['frontend/package.json',readFileSync(new URL('../../../frontend/package.json', import.meta.url), 'utf8')],
    ['tools/scripts/config/nodemon.json',readFileSync(new URL('../../../tools/scripts/config/nodemon.json', import.meta.url), 'utf8')],
    ['tools/scripts/setup-owner-dependencies.mjs',''], ['__backend/index.js',''], ['frontend/scripts/prepare-public-assets.mjs',''],
  ])
  const scopes = files => deviceReport(files).filter(e=>e.spec==='npm').map(e=>e.scope)
  expect(scopes(sources)).toEqual(['host','host'])
  for (const [pkg, names] of [['package.json',['dev','start:dev','backend:dev','frontend:dev']],['frontend/package.json',['dev']]]) {
    for (const name of names) for (const prefix of ['','pre','post']) {
      const data = JSON.parse(sources.get(pkg))
      data.scripts[prefix+name] = 'node __platforms/android/tool.mjs'
      expect(scopes(new Map(sources).set(pkg,JSON.stringify(data)))).toEqual(['dependency','dependency'])
    }
  }
})

it('blocks executable aliases even if the read has matching evidence', async () => {
  const { parse } = await import('@babel/parser')
  const { default: babel } = await import('@babel/traverse')
  const { operations } = await import('../../../tools/device/hostOperations.mjs')
  const { readFingerprint } = await import('../../../tools/device/hostEvidence.mjs')
  const file = 'tools/check-byte-alias.mjs'
  const source = 'const bytes = readFileSync(path); const alias = bytes;'
  const sink = source + 'eval(alias)'
  const fingerprint = text => {
    let hash
    (babel.default ?? babel)(parse(text), {CallExpression(path) {
      if (path.node.callee.name === 'readFileSync') hash = readFingerprint(path,text)
    }})
    return hash
  }
  try {
    operations.set(file,{purpose:'fixture', reads:[fingerprint(source),fingerprint(sink)]})
    const scope = code => deviceReport(new Map([[file,code]]))[0].scope
    expect(scope(source)).toBe('host')
    expect(scope(sink)).toBe('dependency')
    expect(fingerprint(source)).not.toBe(fingerprint(sink))
  } finally { operations.delete(file) }
})

it('requires the indexed package lock for the exact installed WebAudioFont code entry', async () => {
  const { readFileSync } = await import('node:fs')
  const file = 'frontend/scripts/fetch-webaudiofont-presets.mjs'
  const code = readFileSync(new URL('../../../frontend/scripts/fetch-webaudiofont-presets.mjs', import.meta.url), 'utf8')
  const lock = readFileSync(new URL('../../../frontend/package-lock.json', import.meta.url), 'utf8')
  const files = new Map([[file,code],['frontend/package-lock.json',lock]])
  const run = () => deviceReport(files).find(e=>e.kind==='read' && e.line===41)
  expect(run()).toMatchObject({scope:'host',evidence:{type:'external-code'}})
  files.set('frontend/package-lock.json',lock.replace('sha512-k2NKWcYa','sha512-altered'))
  expect(run().scope).toBe('dependency')
  files.set('frontend/package-lock.json',lock)
  files.set(file,code.replace('WebAudioFontPlayer.js','unverified.js'))
  expect(run().scope).toBe('dependency')
})

it('binds a compiler and its output to the actual detector source before and after moving', async () => {
  const { readFileSync } = await import('node:fs')
  const source = readFileSync(new URL('../../../__platforms/esp32/targets/pressure-mat-relay/firmware/tools/test-detector.mjs', import.meta.url), 'utf8')
  const detector = readFileSync(new URL('../../../__app_modules/wellness/fitness/esp32/pressure-mat/test/detector.cpp', import.meta.url), 'utf8')
  const base = '__platforms/esp32/targets/pressure-mat-relay'
  for (const layout of ['current','projected']) {
    const file = base + '/firmware/tools/test-detector.mjs'
    const input = '__app_modules/wellness/fitness/esp32/pressure-mat/test/detector.cpp'
    const files = new Map([[file,source],[input,detector]])
    const commands = links => deviceReport(files,{links,layout}).filter(e => e.kind === 'process')
    const run = links => commands(links).map(e => e.scope)
    const expected = input
    expect(commands().map(e=>e.evidence?.targets)).toEqual([[expected],[expected]])
    expect(run()).toEqual(['host','host'])
    expect(run(new Map([[input,'../../other.cpp']]))).toEqual(['dependency','dependency'])
    files.set(file,source.replace('g++','unknown'))
    expect(run()).toEqual(['dependency','dependency'])
    files.set(file,source.replace('execFileSync(binary','execFileSync(other'))
    expect(run()).toEqual(['dependency','dependency'])
    files.set(file,source)
    files.delete(input)
    expect(run()).toEqual(['dependency','dependency'])
  }
})

it('separates operational bytes from private reads, process launches and imports', async () => {
  const { readFileSync } = await import('node:fs')
  const source = readFileSync(new URL('../../../__app_modules/media/media-library/services/ytdlp-fetch/server.mjs', import.meta.url), 'utf8')
  const file = '__app_modules/media/media-library/services/ytdlp-fetch/server.mjs'
  const files = new Map([[file,source],['__platforms/android/private.js','']])
  const run = () => deviceReport(files).filter(e=>e.from===file)
  expect(run().filter(e=>e.kind==='read').map(e=>e.scope)).toEqual(['data','data','data'])
  files.set(file,source + "\nfs.readFileSync('__platforms/android/private.js'); spawn(cmd); import(plugin)")
  expect(run().slice(-3).map(e=>[e.scope,e.decision])).toEqual([
    ['dependency','deny'],['dependency','review'],['dependency','review'],
  ])
})

it('requires the SDK selector used by the reviewed aapt2 and apksigner invocations', async () => {
  const { readFileSync } = await import('node:fs')
  const source = readFileSync(new URL('../../../__platforms/android/tools/verify-build.mjs', import.meta.url), 'utf8')
  const lib = readFileSync(new URL('../../../__platforms/android/tools/verify-lib.mjs', import.meta.url), 'utf8')
  const file = '__platforms/android/tools/verify-build.mjs'
  const helper = '__platforms/android/tools/verify-lib.mjs'
  const files = new Map([[file,source],[helper,lib]])
  const commands = () => deviceReport(files).filter(e=>e.from===file && [68,107,221].includes(e.line))
  expect(commands().map(e=>e.scope)).toEqual(['host','host','host'])
  files.set(helper, lib.replace('function newestVersion(', "function newestVersion(){return '../private'} function old("))
  expect(commands().every(e=>e.scope==='dependency')).toBe(true)
  files.set(helper,lib)
  files.set(file,source.replaceAll("'aapt2'", "'unknown'"))
  expect(commands().every(e=>e.scope==='dependency')).toBe(true)
})

it('keeps private classes in the nearest Android project', () => {
  const root = '__platforms/android/'
  const client = root + 'audio-bridge/app/src/Client.java'
  const helper = root + 'supervision-guard/src/Helper.java'
  const shell = root + 'shell/src/Shell.java'
  const files = new Map([
    [client, 'import example.guard.Helper;'],
    [helper, 'package example.guard;'],
    [shell, 'import example.guard.Helper;'],
  ])
  expect(classify({from: client, to: helper, kind: 'jvm'})).toBe('deny')
  expect(deviceReport(files).map(({from, to, decision}) => [from, to, decision]))
    .toEqual([[client, helper, 'deny'], [shell, helper, 'deny']])
})

it('rejects explicit includes of another board even under the same platform', () => {
  const root = '__platforms/esp32/targets/'
  const caller = root + 'kitchen-relay/firmware/src/Client.h'
  const other = root + 'ir-blaster/firmware/src/Private.h'
  const local = root + 'kitchen-relay/firmware/src/Private.h'
  const files = new Map([
    [caller, '#include "../../../ir-blaster/firmware/src/Private.h"\n#include "Private.h"'],
    [other, ''], [local, ''],
  ])
  expect(classify({from: caller, to: other, kind: 'include'})).toBe('deny')
  expect(deviceReport(files).map(({to, decision}) => [to, decision])).toEqual([[other, 'deny'], [local, 'allow']])
})

it('binds the composed Android working directory to the indexed wrapper and exact adapter', async () => {
  const { readFileSync } = await import('node:fs')
  const file = 'tools/device/adapters/android.mjs'
  const source = readFileSync(new URL('../../../tools/device/adapters/android.mjs', import.meta.url), 'utf8')
  const wrapper = '__platforms/android/gradlew'
  const files = new Map([[file, source], [wrapper, '']])
  const project = options => deviceReport(files, options).find(e => e.kind === 'path')
  expect(project()).toMatchObject({ scope: 'host', evidence: { type: 'toolchain', targets: [wrapper] } })
  expect(project({ links: new Map([[wrapper, '../other']]) }).scope).toBe('dependency')
  files.delete(wrapper)
  expect(project().scope).toBe('dependency')
  files.set(wrapper, '')
  files.set(file, source.replace("'gradlew'", "'unreviewed'"))
  expect(project().scope).toBe('dependency')
})

it('limits the Mac tool import to its generator entry', () => {
  const from = 'tools/device/adapters/macos.mjs'
  const to = '__platforms/macos/tools/generate-package.mjs'
  expect(classify({ from, to, kind: 'import' })).toBe('allow')
  expect(classify({ from, to, kind: 'read' })).toBe('deny')
  expect(classify({ from, to: '__platforms/macos/tools/extra.mjs', kind: 'import' })).toBe('deny')
})
