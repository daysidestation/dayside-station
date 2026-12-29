import { basename, dirname, extname, join, relative, resolve } from 'node:path/posix'
import { createHash } from 'node:crypto'
import { isBuiltin } from 'node:module'
import { parse } from '@babel/parser'
import { traverseFast } from '@babel/types'
import traverseModule from '@babel/traverse'
import { createModuleResolver } from '../scripts/audit-esm-links.mjs'
import { DEVICE_CONTRACTS, OWNER_ENTRY_POLICY, PUBLIC_OWNER_ENTRIES } from '../scripts/owner-entry-policy.mjs'
import { fixedManifest } from './parity.mjs'
import { firmwareSources, verifyFirmwareEntry, ownerHeader } from './firmwareEntry.mjs'
import { deviceEvidence } from './deviceEvidence.mjs'
import { hostEvidence } from './hostEvidence.mjs'
import { androidFeature, inventory, projectFor } from './inventory.mjs'

const traverse = traverseModule.default ?? traverseModule
const owner = path => path.match(/^(?:__app_modules\/[^/]+\/[^/]+|__(?:capabilities|platforms)\/[^/]+)/)?.[0]
const device = path => path.match(/^(?:_extensions\/[^/]+|__platforms\/[^/]+|(?:__app_modules\/[^/]+\/[^/]+|__capabilities\/[^/]+)\/(?:(?:services|satellites|integrations)\/[^/]+|android|esp32|chromium|macos))(?=\/|$)/)?.[0]
const within = (path, root) => path === root || path.startsWith(root + '/')
const server = path => /^(__backend|frontend)\//.test(path) || /\/(server|browser)\//.test(path)

const school = '__app_modules/learning/school'
const calculator = school + '/services/ti86-app'
const relay = '__platforms/esp32/targets/ticalc-relay/firmware'
// Node tools assemble .86p/.86s transfers or drive emulators outside PlatformIO src/.
function hostTools(path) {
  if (!path.endsWith('.mjs')) return
  if (within(path, calculator + '/tools') || path === calculator + '/ti86.cli.mjs') return calculator
  if (within(path, relay + '/tools')) return relay
}

// Public driver headers identified in the fixed firmware split. Names are
// scoped to a board so copying a driver into a different project grants nothing.
const drivers = new Map([
  ['obd-relay', ['MotionSensor.h']],
  ['ticalc-relay', ['PlugDetect.h','SchoolCalcBleKeyboard.h','SchoolCalcBase64.h','TiLinkTransport.h','TiLinkWire.h']],
  ['content-barcode-relay', ['ScannerHid.h']],
  ['eink-panel', ['PanelDisplay.h']],
  ['ir-blaster', ['InfraredSender.h']],
  ['kitchen-relay', ['KitchenBle.h','ScaleFrame.h','KitchenHid.h']],
  ['omr-relay', ['Buzzer.h','CardColumns.h']],
  ['pressure-mat-relay', ['MatSensor.h']],
  ['rf-blaster', ['PulseRadio.h']],
  ['rfid2-relay', ['ReaderProbe.h']],
])

// Cross-artifact tests inspect exact counterparts. These pairs grant no
// executable imports and do not apply to neighboring scripts or resources.
const feature = name => '__capabilities/' + (name === 'webview-host' ? 'screen-host' : name) + '/android/' + name + '/'
const schoolFirmware = school + '/esp32/ticalc/'
const contractReads = new Map([
  [calculator + '/tools/foreground-listener-contract.test.mjs', [
    schoolFirmware + 'CalculatorRelay.h',
    schoolFirmware + 'SchoolCalcTransportAwareness.h',
    schoolFirmware + 'SchoolCalcTransportAwareness.cpp',
    relay + '/tools/gen-config.mjs',
    dirname(relay) + '/config.example.yml',
  ]],
  [calculator + '/tools/runtime-sync-contract.test.mjs', [schoolFirmware + 'SchoolCalcForegroundWire.h']],
  [calculator + '/tools/ti86-resource-contract.test.mjs', [
    schoolFirmware + 'SchoolCalcRelaySession.h', schoolFirmware + 'CalculatorRelay.h',
  ]],
  ['__backend/src/1_adapters/devices/OrderedLockdownWire.test.mjs',
    [feature('lockdown') + 'payload/src/test/resources/ordered-lockdown.json']],
  ['__capabilities/playback/server/application/usecases/DecideQualityStep.throttle.test.mjs',
    [feature('media-service') + 'shell/src/test/resources/delivery/throttle-2x-720.json']],
  ['tests/unit/device/boundaries.test.mjs', [
    '__platforms/android/tools/port-check.mjs',
    '__platforms/android/tools/verify-build.mjs',
    '__platforms/android/tools/verify-lib.mjs',
    '__platforms/esp32/targets/pressure-mat-relay/firmware/tools/test-detector.mjs',
    '__app_modules/wellness/fitness/esp32/pressure-mat/test/detector.cpp',
    '__app_modules/media/media-library/services/ytdlp-fetch/server.mjs',
  ]],
  ['tests/unit/device/build.test.mjs', [feature('webview-host') + 'payload/build.gradle']],
])

const integrationTargets = new Map([
  ['tests/unit/device/terminal.test.mjs', '__platforms/linux/terminal/policy.mjs'],
  ['tests/unit/device/terminalAddress.test.mjs', '__platforms/linux/terminal/address.mjs'],
  ['tests/unit/device/terminalAnnounced.test.mjs', '__platforms/linux/terminal/announced.mjs'],
  ['tests/unit/device/terminalLookup.test.mjs', '__platforms/linux/terminal/lookup.mjs'],
  ['tests/unit/device/terminalCarry.test.mjs', '__platforms/linux/terminal/carry.mjs'],
  ['tests/unit/device/terminalControl.test.mjs', '__platforms/linux/terminal/control.mjs'],
  ['tools/device/adapters/chromium.mjs', '__platforms/chromium/shell/package.mjs'],
  ['tools/device/adapters/macos.mjs', '__platforms/macos/tools/generate-package.mjs'],
  ['tests/unit/device/macos.test.mjs', '__platforms/macos/tools/generate-package.mjs'],
  ['tests/unit/device/vibration.test.mjs', '__app_modules/wellness/fitness/services/fitness-controller/vibration-simulation.mjs'],
  ['tests/unit/device/parity.test.mjs', '__platforms/chromium/shell/package.mjs'],
  ['tests/integrated/device/share.test.mjs', '__app_modules/household/share/chromium/share/destination.js'],
  ['tests/integrated/device/fitnessIngress.test.mjs', '__app_modules/wellness/fitness/services/fitness-controller/src/dataPathHealth.mjs'],
])

// An owner's Android feature builds against these platform modules. Features
// reach each other through core/spi; a direct dependency is listed here.
const androidKit = /^__platforms\/android\/(?:core|core-testing|shell-api|shell-kit|shell-kit-compose|gradle)(?:\/|$)/
const featureUses = new Map([['car-actions', ['android-auto', 'quick-input']]])

// The caller supplies generated only after verifying the generator's exact bytes and selections.
export function classify({ from, to, kind, generated = false }) {
  if (!to || !from) return 'review'
  const source = device(from), target = device(to)
  if (/^tests\/integration\//.test(from) && /^tests\/_fixtures\//.test(to)) return 'allow'
  if (kind === 'path' && from.endsWith('.test.mjs') && within(from, calculator + '/tools')
      && contractReads.get(from)?.includes(to)) return 'allow'
  if (kind === 'read' && contractReads.get(from)?.includes(to)) return 'allow'
  if (kind === 'import' && integrationTargets.get(from) === to) return 'allow'
  if (kind === 'import' && from.startsWith('tools/cli/') && OWNER_ENTRY_POLICY[to] === 'cli'
      && target?.includes('/services/')) return 'allow'
  const host = hostTools(from)
  if (kind === 'import' && host) {
    if (to === school + '/cli/ti86-host.mjs') return 'allow'
    if (host === calculator && to === school + '/cli/ti86-packs.mjs') return 'allow'
    if (host === relay && to === calculator + '/tools/relay-harness.mjs') return 'allow'
  }
  if (hostTools(to) && host !== hostTools(to) && ['read', 'import', 'include'].includes(kind)) return 'deny'
  // A platform folder contains independent APKs and board projects. Keep
  // physical owner boundaries even when a split input shares its recipe.
  if (source && source === target && projectFor(from) === projectFor(to)) return 'allow'
  const user = androidFeature(from)
  if (user && ['gradle', 'jvm', 'rootFile'].includes(kind)
      && (androidKit.test(to) || featureUses.get(user.name)?.includes(androidFeature(to + '/')?.name))) return 'allow'
  if (kind === 'path' || kind === 'process') return 'review'
  if (source && (server(to) || to.startsWith('tests/'))) return 'deny'
  if (target && server(from)) return 'deny'
  if (target) {
    if (generated === true && source?.startsWith('__platforms/') && !target.startsWith('__platforms/') && target.endsWith('/' + basename(source))) return 'allow'
    if (target.startsWith('__platforms/') && PUBLIC_OWNER_ENTRIES.has(to)) return 'allow'
    return 'deny'
  }
  if (source && owner(to)) {
    if (owner(from)?.startsWith('__capabilities/') && to.startsWith('__app_modules/')) return 'deny'
    if (owner(from)?.startsWith('__platforms/') && to.startsWith('__app_modules/')) return 'deny'
    if (owner(from) === owner(to) && DEVICE_CONTRACTS.has(to)) return 'allow'
    return to.includes('/portable/') && PUBLIC_OWNER_ENTRIES.has(to) ? 'allow' : 'deny'
  }
  return 'allow'
}

const literal = node => node?.type === 'StringLiteral' ? node.value
  : node?.type === 'TemplateLiteral' && !node.expressions.length ? node.quasis[0].value.cooked : null

function javascript(file, text, emit, projectRoot, relevant, localFunction) {
  const ast = parse(text, { sourceType: 'unambiguous', plugins: ['jsx', 'importAttributes', 'typescript'] })
  const name = node => node?.property?.name ?? node?.name
  // Follow immutable lexical bindings only. Do not execute module code or
  // infer roots from variable names like HERE or PROJECT_ROOT.
  function pathOf(node, scope, depth = 0, choices = new Map()) {
    if (!node || depth > 12) return null
    const next = child => pathOf(child, scope, depth + 1, choices)
    if (node.type === 'Identifier') {
      const binding = scope?.getBinding(node.name)
      if (!binding && node.name === '__dirname') return dirname(file)
      if (binding?.kind !== 'const' || !binding.constant || binding.path.node.id?.type !== 'Identifier') return null
      return pathOf(binding.path.node.init, binding.path.scope, depth + 1, choices)
    }
    if (node.type === 'ConditionalExpression') {
      if (!choices.has(node)) choices.set(node, null)
      return next(choices.get(node) ?? node.consequent)
    }
    if (node.type === 'BinaryExpression' && node.operator === '+') {
      const left = next(node.left), right = next(node.right)
      return left == null || right == null ? null : left + right
    }
    if (node.type === 'TemplateLiteral') {
      const parts = node.expressions.map(next)
      return parts.includes(null) ? null : node.quasis.map((q,i) => q.value.cooked + (parts[i] ?? '')).join('')
    }
    if (node.type === 'MemberExpression' && ['href','pathname'].includes(name(node))
        && ['URL','pathToFileURL'].includes(name(node.object.callee))) return next(node.object)
    if (node.type === 'MemberExpression' && node.object.type === 'MetaProperty'
        && node.object.meta.name === 'import') {
      if (name(node) === 'url' || name(node) === 'filename') return file
      if (name(node) === 'dirname') return dirname(file)
    }
    if (node.type === 'NewExpression' && name(node.callee) === 'URL') {
      const [part, base] = node.arguments.map(next)
      return part != null && base === file ? join(dirname(file), part) : null
    }
    if (node.type !== 'CallExpression') return literal(node)
    const fn = name(node.callee)
    if (fn === 'cwd' && name(node.callee.object) === 'process') return '.'
    if (!['join','resolve','dirname','fileURLToPath','pathToFileURL'].includes(fn)) return null
    const parts = node.arguments.map(next)
    if (!parts.length || parts.includes(null)) return null
    if (fn === 'dirname') return dirname(parts[0])
    if (['fileURLToPath','pathToFileURL'].includes(fn)) return parts[0]
    return join(...parts)
  }
  // Bound branch expansion. Keep the unknown edge if analysis runs out of budget.
  function* alternatives(arg, scope) {
    const pending = [new Map()]
    for (let i = 0; pending.length && i < 32; i++) {
      const choices = pending.pop()
      const result = pathOf(arg, scope, 0, choices)
      const branch = [...choices].find(([,value]) => !value)?.[0]
      if (!branch) yield {spec:result, choices}
      else for (const child of [branch.alternate, branch.consequent])
        pending.push(new Map(choices).set(branch, child))
    }
    if (pending.length) yield {spec:null}
  }
  function values(arg, scope) {
    return new Set(Array.from(alternatives(arg, scope), option => option.spec))
  }
  function parsedData(path) {
    if (path.parentPath?.isAwaitExpression()) path = path.parentPath
    const parent = path.parentPath
    if (parent?.isVariableDeclarator() && parent.node.id.type === 'Identifier') {
      const binding = parent.scope.getBinding(parent.node.id.name)
      return binding?.kind === 'const' && binding.constant && binding.referencePaths.length > 0 &&
        binding.referencePaths.every(ref => ref.parentPath.isCallExpression() && parsedData(ref))
    }
    const call = parent?.node
    if (call?.type !== 'CallExpression' || call.arguments[0] !== path.node) return false
    const fn = name(call.callee), obj = name(call.callee.object)
    const object = call.callee.object
    if (object?.type === 'Identifier' && obj === 'JSON')
      return fn === 'parse' && !path.scope.getBinding('JSON')
    const parser = path.scope.getBinding(obj ?? fn)?.path
    if (!['yaml','js-yaml'].includes(parser?.parent?.source?.value)) return false
    if (!object) return parser.isImportSpecifier() && ['parse','load'].includes(parser.node.imported.name)
    return object.type === 'Identifier' && ['parse','load'].includes(fn)
      && (parser.isImportDefaultSpecifier() || parser.isImportNamespaceSpecifier())
  }
  // Only direct equality and string assertions consume file contents as
  // inert values. A matcher callback or an unbound expect cannot prove this.
  function assertedData(path) {
    if (path.parentPath?.isAwaitExpression()) path = path.parentPath
    const call = path.parentPath
    if (!call?.isCallExpression() || call.node.callee.name !== 'expect' || call.node.arguments[0] !== path.node) return false
    const binding = call.scope.getBinding('expect')?.path
    if (!binding?.isImportSpecifier() || binding.parent.source.value !== 'vitest' || binding.node.imported.name !== 'expect') return false
    const member = call.parentPath
    return member?.isMemberExpression() && !member.node.computed && member.parentPath?.isCallExpression() &&
      ['toBe','toEqual','toMatch','toContain'].includes(member.node.property.name)
  }
  function readShape(node, scope, choices, depth = 0) {
    if (!node || depth > 12) return {hint:true}
    if (node.type === 'ConditionalExpression')
      return readShape(choices.get(node), scope, choices, depth + 1)
    if (node.type === 'Identifier') {
      const binding = scope?.getBinding(node.name)
      if (binding?.kind === 'const' && binding.constant && binding.path.node.id?.type === 'Identifier' && binding.path.node.init)
        return readShape(binding.path.node.init, binding.path.scope, choices, depth + 1)
    }
    const parts = ['join','resolve'].includes(name(node.callee)) ? node.arguments : null
    if (parts) {
      const shapes = parts.map(part => readShape(part, scope, choices, depth + 1))
      return { hint: shapes.some(shape => shape.hint), tail: shapes.at(-1)?.tail }
    }
    const children = node.type === 'BinaryExpression' ? [node.left,node.right] :
      node.arguments ?? node.expressions ?? (node.object ? [node.object] : [])
    if (children.some(child => {
      const shape = readShape(child,scope,choices,depth+1)
      return shape.hint || (node.arguments && sourceFile.test(shape.tail))
    })) return {hint:true}
    if (['BinaryExpression','TemplateLiteral'].includes(node.type) && devicePath.test(pathOf(node,scope,depth,choices))) return {hint:true}
    if (node.type === 'BinaryExpression' && node.operator === '+')
      return readShape(node.right, scope, choices, depth + 1)
    const tail = literal(node) ?? node.quasis?.at(-1)?.value.cooked
    const hint = devicePath.test(node.quasis?.map(q=>q.value.cooked).join('/') ?? tail)
    return { hint, tail }
  }
  // A runtime file parameter does not by itself imply a build dependency.
  // Keep unresolved reads in modules with device paths or code consumers
  // blocking even when the argument arrives via a helper or mutable variable.
  const devicePath = /_extensions|__platforms|(?:^|[/\\])(?:satellites|services|integrations|esp32|android|macos|chromium)(?:[/\\]|$)/i
  const sourceFile = /\.(?:[cm]?[jt]sx?|java|kt|swift|gradle|cpp|cc|c|h|hpp|ino|sh|py)\b/i
  const executable = node => node.callee?.type === 'Import' ||
    ['eval','Function','Script','SourceTextModule','runInContext','runInNewContext','runInThisContext',
      'compile','_compile','executeScript','evaluate','onLoad','require'].includes(name(node.callee))
  // Follow expression results and their lexical aliases into executable consumers.
  // Exhaustion cannot justify an exemption based on a filename suffix.
  function feedsCode(path, seen = new Set(), uncertain = true) {
    if (seen.has(path.node)) return false
    if (seen.size >= 128) return true
    seen.add(path.node)
    let child = path
    for (let parent = path.parentPath; parent && !parent.isFunction() && !parent.isStatement(); child = parent, parent = parent.parentPath) {
      if (executable(parent.node)) return true
      // A write *to* a property of the parsed value is not a transfer of
      // that value. Continue following every read of the same binding.
      if (!relevant && parent.isAssignmentExpression({operator:'='}) && child.key === 'left' && child.isMemberExpression()) return false
      if (!relevant && parent.isVariableDeclarator() && parent.node.id.type !== 'Identifier') {
        for (const key of Object.keys(parent.getBindingIdentifiers())) {
          const binding = parent.scope.getBinding(key)
          if (binding ? binding.referencePaths.some(ref => feedsCode(ref, seen, uncertain)) : uncertain) return true
        }
        return false
      }
      const id = parent.isVariableDeclarator() ? parent.node.id : parent.isAssignmentExpression() ? parent.node.left : null
      if (id) {
        // A property write can escape through aliases of the receiver. Only
        // simple lexical bindings have a complete list of references here.
        if (id.type !== 'Identifier') return uncertain
        const binding = parent.scope.getBinding(id.name)
        if (binding ? binding.referencePaths.some(ref => feedsCode(ref, seen, uncertain)) : uncertain) return true
      }
    }
    return false
  }
  let sensitive = false
  if (/\b(?:readFile(?:Sync)?|createReadStream)\s*\(/.test(text)) {
    traverse(ast, { enter({node,scope,parent}) {
      if (sensitive) return
      if (node.type === 'StringLiteral' || node.type === 'TemplateElement') {
        const value = node.value.cooked ?? node.value
        // A server domain service is outside the app-level services root.
        const domain = /(?:^|\/)server\/domain\/services\/|^(?:\.\.\/)+domain\/services\//.test(value)
        sensitive = devicePath.test(domain ? value.replace('/domain/services/', '/domain/') : value)
          || /^(?:text|application)\/javascript\b/i.test(value)
          || (sourceFile.test(value) && ['VariableDeclarator','AssignmentExpression'].includes(parent.type))
      }
      if (node.type === 'BinaryExpression' || node.type === 'TemplateLiteral')
        sensitive = devicePath.test(pathOf(node,scope))
      if (executable(node) && node.callee.type !== 'Import' && name(node.callee) !== 'require') sensitive = true
    } })
  }
  function ordinaryFunction(node, scope) {
    if (node.type !== 'Identifier') return false
    const binding = scope.getBinding(node.name)
    if (!binding || binding.constantViolations.length) return false
    if (binding.path.isFunctionDeclaration()) return true
    return binding.path.isImportSpecifier() &&
      localFunction(binding.path.parent.source.value, binding.path.node.imported.name)
  }
  function stylesheetResolution(path, arg) {
    if (arg?.type !== 'MemberExpression' || arg.computed || name(arg) !== 'path') return false
    const callback = path.getFunctionParent()
    const call = callback?.parentPath.node
    const options = call?.arguments?.[0]
    const filter = options?.properties?.[0]
    if (arg.object.type !== 'Identifier') return false
    const binding = path.scope.getBinding(arg.object.name)
    return call?.type === 'CallExpression' && name(call.callee) === 'onResolve' &&
      call.arguments[1] === callback.node && options.properties?.length === 1 &&
      filter?.key?.name === 'filter' && !filter.computed && filter.value?.type === 'RegExpLiteral' &&
      filter.value.pattern === '\\.(scss|css)$' && filter.value.flags === '' &&
      binding?.path.node === callback.node.params[0] && !binding.constantViolations.length
  }
  function visit(path) {
    const {node, scope} = path
    const line = node.loc.start.line
    if (node.source && /^(ImportDeclaration|ExportAllDeclaration|ExportNamedDeclaration|ImportExpression)$/.test(node.type))
      emit(line, 'import', literal(node.source))
    if (node.type !== 'CallExpression') return
    const fn = name(node.callee), arg = node.arguments[0]
    if (node.callee.type === 'Import' || fn === 'require' || (fn === 'resolve' && name(node.callee.object) === 'require')) {
      const binding = arg?.type === 'Identifier' && scope.getBinding(arg.name)
      const url = binding?.path?.isImportDefaultSpecifier() && !binding.constantViolations.length &&
        binding.path.parent.source.value
      const style = fn === 'resolve' && stylesheetResolution(path, arg)
      const specs = url && url.endsWith('?url') ? [url] : values(arg, scope)
      for (const spec of specs) emit(line, 'import', spec, null, false, false, style)
    }
    if (['readFile', 'readFileSync', 'createReadStream'].includes(fn)) {
      const code = feedsCode(path)
      // A source review can account for property escapes. A known code
      // sink (or exhausted analysis) always wins over matching evidence.
      const executableInput = code && !relevant && feedsCode(path, new Set(), false)
      const parsed = relevant ? parsedData(path) && ['Identifier','MemberExpression'].includes(arg?.type) :
        arg && (parsedData(path) || assertedData(path)) && !sourceFile.test(text.slice(arg.start,arg.end))
      for (const {spec, choices} of alternatives(arg, scope)) {
        const { hint, tail } = choices ? readShape(arg, scope, choices) : {hint:true}
        const runtime = !sensitive && !spec && !tail && arg && !parsed &&
          !sourceFile.test(text.slice(arg.start,arg.end))
        emit(line, 'read', spec, tail, parsed, hint || code, runtime, path, executableInput)
      }
    }
    if (['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork'].includes(fn)) {
      const local = ordinaryFunction(node.callee, scope)
      for (const cmd of values(arg, scope)) {
        const interpreter = /^(?:node(?:js)?|[akz]?sh|bash|dash|fish|ash|csh|python[\d.]*|ruby|perl|deno|bun|pwsh)$/
        if (fn !== 'fork' && (name(arg) === 'execPath' || (cmd && interpreter.test(basename(cmd))))) {
          // A repository executable named like an interpreter is itself a dependency.
          if (cmd?.includes('/') && (!cmd.startsWith('/') || within(cmd, resolve(projectRoot))))
            emit(line, 'process', cmd.startsWith('/') ? relative(projectRoot, cmd) : cmd)
          const args = node.arguments[1]
          const binding = args?.type === 'Identifier' && scope.getBinding(args.name)
          const immutable = binding?.kind === 'const' && binding.constant && binding.referencePaths.length === 1
          const scripts = immutable ? values(binding.path.node.init?.elements?.[0], binding.path.scope) : values(args?.elements?.[0], scope)
          // Options can introduce code, modules or additional flags. Never infer
          // the script from the executable or assume a positional argument.
          for (const script of scripts) emit(line, 'process', script?.startsWith('-') ? null : script)
        } else {
          const args = node.arguments[1]
          const sdkQuery = args?.type === 'ArrayExpression' && args.elements.length === 1 &&
            literal(args.elements[0]) === '--show-sdk-path'
          const tool = fn !== 'fork' && (cmd !== 'xcrun' || sdkQuery)
          emit(line, 'process', cmd, tool ? 'host-command' : null, false, false, local)
        }
      }
    }
    if (['join', 'resolve'].includes(fn) && node.arguments.some(a => /_extensions|__platforms|satellites\/|(?:__app_modules\/[^/]+\/[^/]+|__capabilities\/[^/]+)\/(?:services|integrations|android|macos|esp32|chromium)\//.test(literal(a))))
      for (const spec of values(node, scope)) emit(line, 'path', spec)
  }
  // Babel scope analysis is only needed for calls that can reference bindings.
  if (/\b(?:import|require|readFile(?:Sync)?|createReadStream|execFile(?:Sync)?|spawn(?:Sync)?|fork|join|resolve)\s*\(/.test(text))
    traverse(ast, { enter: visit })
  else traverseFast(ast, node => visit({ node }))
}

function uncomment(text) {
  return text.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    token => token.startsWith('/') ? token.replace(/[^\n]/g, ' ') : token)
}

function native(file, text, emit) {
  const code = /\.(py|sh)$/.test(file) ? text : uncomment(text)
  function matches(re, kind) {
    for (const m of code.matchAll(re)) emit(code.slice(0, m.index).split('\n').length, kind, m[1])
  }
  if (/\.gradle(?:\.kts)?$/.test(file)) {
    if (/settings\.gradle(?:\.kts)?$/.test(file)) {
      for (const line of code.matchAll(/(?:^[ \t]*|[){;]\s*)include\b([^\n]*)/gm)) {
        const args = line[1].trim().replace(/^\(/, '').replace(/\)\s*;?$/, '')
        for (const arg of args.split(',')) {
          const literal = arg.trim().match(/^["'](:[^"']+)["'];?$/)
          emit(code.slice(0, line.index + line[0].indexOf('include')).split('\n').length, 'gradle', literal?.[1])
        }
      }
    }
    // Match every invocation. Only an entire literal argument resolves statically.
    matches(/\bproject\s*\(\s*(?:path\s*[:=]\s*)?(?:["']([^"']+)["'](?=\s*[,)]))?/g, 'gradle')
    for (const call of code.matchAll(/\b(rootProject\s*\.\s*)?file\s*\(\s*(?:["']([^"'$]+)["'](?=\s*\)))?/g)) {
      const testInput = call[1] && /(?:^|\n)\s*tasks\.withType\(Test\)\.configureEach\s*\{\s*inputs\.file\($/.test(code.slice(0, call.index))
        && /^\)\)\s*\}/.test(code.slice(call.index + call[0].length))
      emit(code.slice(0, call.index).split('\n').length, call[1] ? 'rootFile' : 'read', call[2], testInput && 'test-input')
    }
    matches(/\bapply\s+from\s*:(?!\s*(?:rootProject\s*\.\s*)?file\s*\()\s*(?:["']([^"'$]+)["'](?=\s*(?:;|$)))?/gm, 'read')
  } else if (file.endsWith('.swift')) {
    matches(/\bpath\s*:\s*(?:"([^"]+)"(?=\s*[,)]|\s*$)|[^,\n)]+)/gm, 'swiftpm')
    matches(/^[ \t]*import\s+([\w.]+)/gm, 'swift')
  } else if (/\.(java|kt)$/.test(file)) {
    matches(/^[ \t]*import\s+(?:static\s+)?([\w.*]+)/gm, 'jvm')
  } else if (/\.(cpp|cc|c|h|hpp|ino)$/.test(file)) {
    for (const m of code.matchAll(/^[ \t]*#[ \t]*include\b([^\n]*)/gm)) {
      const literal = m[1].trim().match(/^(?:"([^"]+)"|<([^>]+)>)$/)
      emit(code.slice(0, m.index).split('\n').length, 'include', literal?.[1] ?? literal?.[2])
    }
  } else {
    matches(/^(?!\s*#)[^#\n]*?((?:[.\w/-]*\/)?(?:_extensions|__platforms|__app_modules|__backend|__capabilities)\/[.\w/-]+)/gm, 'path')
  }
}

export const auditSource = path => /\.(?:[cm]?[jt]sx?|java|kt|gradle|gradle\.kts|swift|cpp|cc|c|h|hpp|ino|sh|py)$/.test(path)

// Both reports now validate the same physical destinations.
export function deviceReport(files, { layout = 'current', projectRoot = process.cwd(), aliases = new Map(), links = new Map(), testPackages = new Set(),
  imports = {}, backendImports = imports, verifyGenerated, generatedConfig, externalModule, externalNative, gradleProjects } = {}) {
  if (!['current', 'projected'].includes(layout)) throw Error('Unknown layout')
  const targets = inventory(files.keys())
  const firmware = new Map(), compilers = new Map()
  for (const board of targets.filter(t => t.config)) {
    const main = board.destination + '/firmware/src/main.cpp'
    if (!files.has(main)) {
      if (files.has(board.config)) throw Error('Missing firmware entry ' + main)
      continue
    }
    const variants = Object.keys(board.variants).map(name => fixedManifest(board, name, files))
    const compiler = firmwareSources(board, variants[0])
    if (compiler) {
      const script = board.destination + '/firmware/tools/owner.py'
      if (!files.has(script)) throw Error('Missing firmware compiler ' + script)
      compilers.set(script, compiler)
    }
    firmware.set(main, { verify: verifyFirmwareEntry(board, variants), target: variants[0].modules[0].entry })
  }
  // Both report views now describe physical files.
  const destination = path => path
  const resolveModule = createModuleResolver({ projectRoot, imports, backendImports })
  const paths = new Set(), classes = new Map(), headers = new Map()
  for (const [path, text] of files) {
    for (let p = path; p !== '.'; p = dirname(p)) paths.add(p)
    if (/\.(java|kt)$/.test(path)) {
      const pkg = uncomment(text).match(/^\s*package\s+([\w.]+)/m)?.[1]
      if (pkg) {
        const keys = path.endsWith('.kt')
          ? [...uncomment(text).matchAll(/^(?:(?:public|internal|data|sealed|open|enum|inline) )*(?:class|object|interface|fun|val|var) (?:[\w.]+\.)?(\w+)/gm)].map(m => m[1])
          : [basename(path).split('.')[0]]
        for (const name of new Set(keys)) {
          const key = pkg + '.' + name
          classes.set(key, classes.has(key) ? null : path)
        }
        const wildcard = pkg + '.*'
        if (!classes.has(wildcard)) classes.set(wildcard, dirname(path))
        else if (classes.get(wildcard) !== dirname(path)) classes.set(wildcard, null)
      }
    }
    if (/\.h(pp)?$/.test(path)) headers.set(basename(path), headers.has(basename(path)) ? null : path)
  }
  const ambiguous = [...classes].filter(([,path]) => !path).map(([key]) => key)
  function lookup(file, spec, kind) {
    if (!spec) return null
    if (kind === 'jvm') {
      for (let key = spec; key.includes('.'); key = key.slice(0, key.lastIndexOf('.')))
        if (classes.has(key)) return classes.get(key)
      return null
    }
    if (kind === 'swift') {
      const candidates = [...paths].filter(p => p.endsWith('/Sources/' + spec))
      if (candidates.length === 1) return candidates[0]
      return null
    }
    if (kind === 'gradle' || kind === 'rootFile') {
      const half = /^:capabilities:([\w-]+)(?::([\w-]+))?$/.exec(spec)
      if (kind === 'gradle' && half) {
        const own = [...paths].find(p => p.endsWith('/capability.yml') && androidFeature(p)?.name === half[1])
        if (own) return join(dirname(own), half[2] ?? '')
      }
      // An owner's feature is a module of the Android platform's Gradle project.
      let root = androidFeature(file) ? projectFor(file).destination : dirname(file)
      while (root !== '.' && !['settings.gradle', 'settings.gradle.kts'].some(f => paths.has(join(root, f)))) root = dirname(root)
      if (kind === 'rootFile') return join(root, spec)
      if (spec.includes('$')) return null
      return join(root, spec.replaceAll(':', '/'))
    }
    if (kind === 'include') {
      const local = join(dirname(file), spec)
      if (files.has(local)) return local
      const board = projectFor(file)
      if (board?.config) {
        if (/\/test\/(mame\/HostArduinoShim|tilem\/TilemHostArduinoShim)\.cpp$/.test(file)
            && ['Arduino.h', 'esp_timer.h'].includes(spec)) {
          const shim = board.fixed.moves['firmware/test/mame/host/' + spec]
          if (files.has(shim)) return shim
        }
        const published = board.fixed.moves['firmware/src/' + spec] ?? board.fixed.moves['firmware/include/' + spec]
        if (published && files.has(published)) return published
        const include = join(board.destination, 'firmware/include', spec)
        if (files.has(include)) return include
        const source = join(board.destination, 'firmware/src', spec)
        if (files.has(source)) return source
        return null
      }
      if (spec.includes('/')) return null
      return headers.get(basename(spec)) ?? null
    }
    if (paths.has(spec) || /^(?:__|_extensions\/)/.test(spec)) return spec
    for (const [prefix, path] of aliases)
      if (within(spec, prefix)) {
        const local = relative(projectRoot, resolve(path, '.' + spec.slice(prefix.length)))
        if (local.startsWith('frontend/node_modules/') && kind === 'import' && !device(file))
          return externalModule?.('frontend/package.json', spec) ? false : null
        return local
      }
    if (kind !== 'import') return join(dirname(file), spec)
    const result = resolveModule(resolve(projectRoot, file), spec)
    if (result.kind === 'local') return relative(projectRoot, result.file)
    if (result.kind === 'external' && !device(file) && /\.test\.[cm]?[jt]sx?$/.test(file)
        && testPackages.has(spec) && externalModule?.('frontend/package.json', spec)) return false
    return isBuiltin(spec) || (result.kind === 'external' && externalModule?.(file, spec)) ? false : null
  }
  const edges = []
  for (const [file, text] of files) {
    if (!auditSource(file) || links.has(file)) continue
    const relevant = device(file)
    const wrapper = firmware.get(file)
    const compiler = compilers.get(file)
    // This exact comparison loop consumes columns 2 and 3 of the indexed TSV.
    // A change to the reader restores the unresolved dynamic reads.
    const portMap = file === '__platforms/android/tools/port-check.mjs' &&
      createHash('sha256').update(text).digest('hex') === '62ff6fab5a347408d21a376b09523548625bcd772b1abea4312a90997354ac6d'
      ? files.get(join(dirname(file), 'port-map.tsv')) : null
    const ports = portMap?.trim().split('\n')
    // Only the exact reviewed comparison table may name inputs in another
    // project. Still report each side of any edited or unrecognized row.
    const reviewedPorts = portMap &&
      createHash('sha256').update(portMap).digest('hex') === '2a63c61a9bd511915d0596bb842ba9fce8bb805298c662851cf3779002bc9a11'
    const contract = relevant ? deviceEvidence(file, text, files, links, destination)
      : hostEvidence(file, text, files, links, device, destination, projectRoot)
    function emit(line, kind, spec, tail, parsed = false, hint = false, runtime = false, path, executableInput = false) {
      if (ports?.length && kind === 'read' && spec === null && [21,22].includes(line)) {
        for (const row of ports) emit(line, kind, row.split('\t')[line - 20])
        return
      }
      if (kind === 'gradle' && (!spec || spec.includes('$')) && gradleProjects) {
        const projects = gradleProjects(file, text.split('\n')[line - 1]?.trim())
        if (projects?.length && projects.every(p => /^:[\w:-]+$/.test(p))) {
          for (const project of projects) emit(line, kind, project, 'device-selection')
          return
        }
      }
      const review = contract && contract(line, kind, spec, path)
      // Only a resolved external implementation can satisfy a code sink.
      // Byte evidence never authorizes execution.
      const proof = !executableInput || (review?.type === 'external-code' && review.targets[0] === spec) ? review : null
      // Expose the injected controller launch as a concrete process edge.
      if (proof?.type === 'simulation') spec = proof.targets[0]
      let raw = lookup(file, kind === 'import' ? spec?.split('?')[0] : spec, kind)
      if (raw === false) return
      const visited = new Set()
      while (raw && links.size) {
        const link = [...links.keys()].find(key => within(raw,key))
        if (!link) break
        const target = links.get(link)
        const cycle = visited.has(link)
        visited.add(link)
        if (cycle || !target || target.startsWith('/')) {
          raw = null
          break
        }
        raw = join(dirname(link), target, raw.slice(link.length))
        if (within(raw,'..')) raw = null
      }
      if (!raw && !visited.size && spec && ['jvm','include','swift'].includes(kind)
          && !(kind === 'swift' && [...paths].some(p => p.endsWith('/Sources/' + spec)))
          && !(kind === 'include' && (basename(spec) === 'config.h' || headers.get(basename(spec)) === null))
          && !(kind === 'jvm' && ambiguous.some(key => spec === key || spec.startsWith(key + '.')))
          && externalNative?.(file,kind,spec)) return
      const candidates = kind === 'import' && raw && !extname(raw)
        ? [raw, ...['.js', '.mjs', '.jsx', '.ts', '.tsx'].flatMap(ext => [raw + ext, raw + '/index' + ext])]
        : [raw]
      const directories = ['gradle','swiftpm','swift','jvm'].includes(kind)
      const matches = candidates.filter(path => directories ? paths.has(path) : files.has(path))
      // An extension fallback can itself select a link. Never treat its blob
      // as an ordinary host source if it has not gone through link resolution.
      const resolved = matches.length === 1 && !links.has(matches[0]) ? matches[0] : null
      if (!relevant && resolved && !device(resolved) && !projectFor(resolved)) return
      const from = destination(file), to = resolved && destination(resolved)
      const verify = wrapper?.verify ?? verifyGenerated
      const generated = !!to && (verify?.({ file, text, target: resolved }) === true ||
        (kind === 'compile' && compiler?.text === text && compiler.sources.includes(to) && !visited.size))
      const board = projectFor(file)
      const contribution = kind === 'include' && resolved && !visited.size
        && ownerHeader(projectFor(resolved), file, text) === resolved
      const driver = kind === 'include' && board?.config && Object.values(board.fixed.moves).includes(file)
        && resolved === board.destination + '/firmware/src/' + spec
        && drivers.get(basename(board.destination))?.includes(spec)
      const testInput = kind === 'rootFile' && tail === 'test-input'
        && from === feature('quick-input') + 'shell/build.gradle'
        && to === '__capabilities/device-dispatch/shared/zoomInviteCases.json'
      const entry = kind === 'process' && (
        ((file === 'tests/_lib/fitness-test-utils.mjs' || proof?.type === 'simulation') && to === '__app_modules/wellness/fitness/services/fitness-controller/simulation.mjs')
        || (file === 'tests/unit/device/commands.test.mjs' && ['tools/cli/ti86.cli.mjs','tools/cli/simulation.mjs'].includes(to))
        || (file === 'tests/integrated/device/scanner.test.mjs' && to === '__app_modules/wellness/fitness/services/fingerprint/test/emitScan.mjs'))
      const hinted = hint || /(?:^|\/)(?:_extensions|__platforms|satellites|services|integrations|esp32|android|macos|chromium)\//.test(spec)
      const data = kind === 'read' && !resolved && !hinted && ((parsed && !spec && (!tail || !/\.[^./]+$/.test(tail))) || /\.(?:json|ya?ml|csv|tsv|png|jpe?g|pdf|bin|rom|86[ps])$/i.test(spec || tail)
        || (!relevant && /\.(?:mxl|bak|image|ya?ml\.\d+)$/i.test(spec || tail)))
      const hostCommand = kind === 'process' && !resolved && tail === 'host-command' && /^(git|unzip|z80asm|pio|ffmpeg|ffprobe|pdftoppm|pdftotext|sips|exiftool|ls|lsof|gs|magick|identify|rsvg-convert|tail|openssl|xcrun)$/.test(spec)
      // This exact helper canonicalizes the URL and rejects both device layouts.
      // Any change to its code restores the dynamic import review.
      const guarded = kind === 'import' && !spec &&
        createHash('sha256').update(text).digest('hex') === '103f327d9a32db319fcb000c28664a6ca3fa122d90e780ad349824dab9379293'
      const packageName = kind === 'import' && !raw && spec && ![...aliases.keys()].some(alias => within(spec,alias))
        && /^(?:@[\w.-]+\/)?[a-z0-9][\w.-]*(?:\/[\w.-]+)*$/i.test(spec ?? '')
        && !spec.split('/').some(part => ['.','..','node_modules'].includes(part))
        && resolveModule(resolve(projectRoot,file),spec).kind === 'external'
      const hostRead = kind === 'read'
        && (/\.(?:log|md|txt|html|s?css|svg|xml|conf|ini|env|jsonl|ndjson|gif|mp3|webm|srm|glslp|nfo|lock|xlsx|musicxml)(?:\.\d+)?$/i.test(spec || tail)
          || /^\/proc\/(?:meminfo|bus\/input\/devices)$/.test(spec))
      // Release tests exercise product contracts outside the APK. Require the
      // exact indexed test itself, without resolving through a link.
      const release = kind === 'path' && proof?.type === 'device-operation' && resolved &&
        !visited.size && spec === resolved && proof.targets.includes(resolved)
      const operation = (release || !resolved) && !visited.size && proof?.type === 'device-operation' && proof
      // A reviewed toolchain may set cwd to its indexed Gradle wrapper's own
      // directory. Any change of adapter, path, wrapper or link invalidates it.
      const wrapperDirectory = kind === 'path' && proof?.type === 'toolchain' && raw === spec
        && proof.targets.includes(spec + '/gradlew')
      const evidence = !relevant && !resolved && !visited.size
        && (wrapperDirectory || (!device(raw || '') && !device(spec || ''))) && proof
      const host = operation?.scope === 'host' || evidence || hostCommand || (!relevant && !hinted && !resolved && (runtime || packageName || guarded || hostRead))
      const provisioning = !resolved && (
        (kind === 'rootFile' && externalNative?.(file, kind, spec)) ||
        (kind === 'include' && spec === 'config.h' && generatedConfig?.(file)))
      const scope = visited.size && !resolved ? 'dependency' : provisioning ? 'provisioning' : data || operation?.scope === 'data' ? 'data' : host ? 'host' : 'dependency'
      // The platform's reviewed build scripts include whichever features a
      // device selected. A script that names one feature stays denied.
      const selection = kind === 'gradle' && tail === 'device-selection'
        && from.startsWith('__platforms/android/') && androidFeature(to + '/') && !visited.size
      const policyComparison = reviewedPorts && [21,22].includes(line) && kind === 'read' && !visited.size && to && to === spec
      const decision = kind === 'registration' ? 'deny' : contribution || driver || entry || testInput || selection || policyComparison ? 'allow'
        : classify({ from, to, kind, generated })
      const projected = layout === 'projected'
      edges.push({ from: projected ? from : file, line, kind, scope, spec, to: projected ? to : resolved,
        owner: owner(to || destination(raw || '')) ?? (raw?.startsWith('__backend/') ? '__backend' : owner(from)),
        consumerOwner: owner(from) ?? projectFor(file)?.owner ?? from.split('/')[0],
        ...(proof && (evidence || entry || operation) ? { evidence: projected && operation
          ? { ...proof, targets: proof.targets.map(destination) } : proof } : {}), decision })
    }
    if (compiler) {
      if (text !== compiler.text) emit(1, 'registration', file)
      else for (const source of compiler.sources) emit(4, 'compile', source)
      continue
    }
    if (wrapper && !wrapper.verify({file, text, target: wrapper.target}))
      emit(1, 'registration', wrapper.target)
    if (/\.[cm]?[jt]sx?$/.test(file)) {
      try {
        javascript(file, text, emit, projectRoot, relevant, (spec, fn) => {
          if (!spec.startsWith('.')) return false
          const target = join(dirname(file), spec)
          if (device(target) || links.has(target) || !files.get(target)) return false
          const source = parse(files.get(target), { sourceType:'module', plugins:['jsx','typescript'] })
          return source.program.body.some(n => n.type === 'ExportNamedDeclaration' &&
            n.declaration?.type === 'FunctionDeclaration' && n.declaration.id.name === fn)
        })
      }
      catch (error) {
        if (!(error instanceof SyntaxError)) throw error
        emit(error.loc?.line ?? 1, 'parse', null)
      }
    } else native(file, text, emit)
  }
  return edges
}
