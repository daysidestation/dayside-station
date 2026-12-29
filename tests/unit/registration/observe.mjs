import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseSync, traverse } from '@babel/core'
import { createElement } from 'react'
import { renderHook } from '@testing-library/react'
import webcamIcon from '../../../frontend/src/assets/app-icons/webcam.svg'
import keycodeIcon from '../../../frontend/src/assets/app-icons/keycode.svg'
import familySelectorIcon from '../../../frontend/src/assets/app-icons/family-selector.svg'
import glympseIcon from '../../../frontend/src/assets/app-icons/glympse.svg'
import websocketIcon from '../../../frontend/src/assets/app-icons/websocket.svg'
import { gratitudeIcon } from '../../../__app_modules/personal/gratitude/browser/assets.mjs'
import wrapupIcon from '../../../__app_modules/household/home/browser/assets/wrap-up-icon.mjs'
import officeOffIcon from '../../../__app_modules/household/home/browser/assets/office-off-icon.mjs'
import { videocallIcon } from '../../../__app_modules/household/homeline/browser/assets.mjs'
import { MemoryRouter } from 'react-router-dom'
import * as redirects from '../../../frontend/src/routeRedirects.jsx'
import { PublicAuthContext } from '../../../frontend/src/modules/Auth/PublicAuthContext.jsx'
import { AccessSessionContext } from '../../../frontend/src/modules/Auth/useAccessSession.js'
import { useAppLauncher } from '../../../frontend/src/lib/ui/chrome/useAppLauncher.js'
import { getAllApps } from '../../../frontend/src/lib/appRegistry.js'
import { registerBuiltinWidgets } from '../../../frontend/src/composition/screens/widgets/builtins.js'
import { getModule } from '../../../__app_modules/wellness/fitness/browser/index.js'
import { SCREEN_APP_IDS, SCREEN_APP_DEFINITIONS } from '../../../__capabilities/screen-host/portable/appIds.mjs'
import { FEATURES } from '../../../__backend/src/5_composition/featureCatalog.mjs'
import { browserRouteInventoryPlugin } from '../../../frontend/scripts/browser-route-inventory.mjs'
import { loadContractManifests } from '../../../__backend/src/0_system/config/apiContractLoader.mjs'
import { createBrowserSurfaceCatalog, inspectBuiltBrowserSurfaces } from '../../../__backend/src/5_composition/access/browserSurfaceInventory.mjs'
import { inventory } from '../../../__backend/src/5_composition/access/operationInventory.mjs'
import { compileContracts } from '../../../__backend/src/5_composition/access/contractCatalog.mjs'
import { browserEntryResolvers } from '../../../__backend/src/5_composition/access/browserEntryContract.mjs'
import { iamContracts, nativePilotContract } from '../../../__backend/src/5_composition/access/policyAdministration.mjs'

const main = resolve('frontend/src/main.jsx')
const admin = resolve('frontend/src/Apps/AdminApp.jsx')

// Follow frontend/api.contract.test.mjs through installation without importing its tests.
function installedRoutes() {
  let manifest
  browserRouteInventoryPlugin({
    sourceFile: main,
    applicationRegistry: resolve('frontend/src/lib/appRegistry.js'),
    nested: [{ parent: '/admin/*', sourceFile: admin }],
  }).generateBundle.call({ emitFile(asset) { manifest = JSON.parse(asset.source) } })

  const catalog = createBrowserSurfaceCatalog()
  const [browser, iam] = loadContractManifests(['frontend', ...iamContracts.owners])
  const [backend] = loadContractManifests(['__backend'])
  const pilot = nativePilotContract(iam)
  const manifests = [browser, pilot, {
    version: 1, owner: backend.owner, operations: [],
    permissions: backend.permissions.filter(row => row.id === 'access.sessions.self'),
  }]
  const { mounted, opaque } = inspectBuiltBrowserSurfaces(manifest, catalog)
  if (opaque.length) throw new Error(JSON.stringify(opaque))
  const { rows } = inventory({ mounted, registrations: catalog.inventory() })
  rows.push(...pilot.operations.filter(row => row.channel === 'http').map(row => ({ ...row, observed: true })))
  const result = compileContracts({ catalog, manifests, rows, resolvers: { ...iamContracts.resolvers, ...browserEntryResolvers } })
  if (result.issues.length) throw new Error(JSON.stringify(result.issues))
  const observed = new Map(mounted.map(row => [row.operation, row.browserRender]))
  return result.operations.filter(row => row.channel === 'spa').map(({ operation, operationId, surfaceId, action }) =>
    ({ operation, operationId, surfaceId, action, render: observed.get(operation) }))
}

function launcher(context, session = null, includeDirectory = false) {
  const { result, unmount } = renderHook(() => useAppLauncher('Station'), {
    wrapper: ({ children }) => createElement(PublicAuthContext.Provider, { value: context },
      createElement(AccessSessionContext.Provider, { value: session }, children)),
  })
  const { home, apps, switcher, sessionState, adminScope } = result.current
  unmount()
  const snapshot = { home, apps: apps.map(app => app.id), switcher: switcher.map(app => app.id), sessionState, adminScope }
  if (includeDirectory) {
    snapshot.directory = switcher.map(({ icon, ...app }) => ({ ...app, icon: icon.displayName }))
  }
  return snapshot
}

function launchers() {
  const scoped = { data: { sessionMode: 'scoped', householdId: 'house' } }
  const session = { state: 'signed-in', accountId: 'a', personId: 'p', sessionId: 's', householdId: 'house', apps: ['finance', 'auto', 'admin'] }
  const legacy = { data: { browserAccess: { signedIn: true, apps: ['admin'] } } }
  return {
    guest: launcher({ data: { browserAccess: { signedIn: false, apps: ['admin', 'finance'] } } }),
    legacy: launcher(legacy),
    scoped: launcher(scoped, session, true),
    stepUp: launcher(scoped, { ...session, stepUpApps: ['admin'] }),
    disabled: launcher({ ...legacy, featuresOff: [{ pages: ['/study', '/health/history', '/note'] }, FEATURES.find(f => f.id === 'homeline')] }),
  }
}

// The access inventory deliberately strips RouteActivity and Navigate props.
function routeDetails() {
  const activities = {}
  const targets = {}
  const prop = (node, name) => node.attributes.find(attr => attr.name?.name === name)?.value?.value
  const generated = resolve('frontend/src/composition/generated/Routes.jsx')
  const sources = [main, admin]
  if (existsSync(generated)) sources.push(generated)
  for (const file of sources) {
    const ast = parseSync(readFileSync(file, 'utf8'), {
      babelrc: false, configFile: false, parserOpts: { plugins: ['jsx'] },
    })
    traverse(ast, {
      JSXOpeningElement(path) {
        const tag = path.node.name.name
        if (tag !== 'RouteActivity' && tag !== 'Navigate') return
        const route = path.findParent(p => p.isJSXOpeningElement() && p.node.name.name === 'Route')
        const owner = path.findParent(p => p.isFunctionDeclaration() || p.isVariableDeclarator())
        const key = route ? (file === admin ? '/admin/' : '') + (prop(route.node, 'path') ?? '(index)') : owner.node.id.name
        if (tag === 'RouteActivity') activities[key] = prop(path.node, 'appId')
        else targets[key] = prop(path.node, 'to')
      },
    })
  }
  for (const [name, from] of Object.entries({
    MediaRedirect: '/media', OfficeRedirect: '/office', TVRedirect: '/tv', SchoolDeepLinkRedirect: '/school/subject/demo',
    TeacherNextRedirect: '/school/teacher-next/demo',
  })) {
    const { result, unmount } = renderHook(redirects[name], {
      wrapper: ({ children }) => createElement(MemoryRouter, { initialEntries: [from + '?preview=demo'] }, children),
    })
    targets[name] = result.current.props.to
    unmount()
  }
  return { activities, targets }
}

function widgets() {
  const registry = registerBuiltinWidgets()
  const keys = registry.list()
  // Exercise legacy lookups independently of the current manifest IDs.
  const ids = [
    'fitness_chart', 'camera_view', 'jumping_jack_game', 'component_showcase', 'pose_demo',
    'vibration_monitor', 'session-browser', 'fitness_session', 'cycle_challenge_demo', 'cycle_game',
    'skyline_glider', 'skyline_invaders', 'skyline_invaders_spike', 'reflex_ball', 'dance_party',
    'fingerprint_manager', 'emulator', 'fitness_instruction', 'bank',
  ]
  const aliases = {}
  for (const id of ids) {
    for (const spelling of [id, id.replaceAll('_', '-')]) {
      const component = getModule(spelling)
      aliases[spelling] = keys.find(key => registry.get(key) === component)
    }
  }
  return { keys, aliases }
}

const assets = { webcamIcon, videocallIcon, gratitudeIcon, wrapupIcon, officeOffIcon,
  keycodeIcon, familySelectorIcon, glympseIcon, websocketIcon }

export async function observe() {
  const apps = getAllApps().map(({ id, label, icon, param, participantLaunch = null }) => ({
    id, label, icon: icon === null ? null : Object.keys(assets).find(name => assets[name] === icon),
    param, participantLaunch,
  }))
  return {
    routes: installedRoutes(), ...routeDetails(), launchers: launchers(),
    apps, screenIds: SCREEN_APP_IDS, definitions: SCREEN_APP_DEFINITIONS, features: FEATURES,
    widgets: widgets(),
  }
}
