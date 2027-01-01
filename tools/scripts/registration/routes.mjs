import { posix } from 'node:path';
import { browserRenderPolicy, validBrowserEntryMetadata } from '../../../__backend/src/5_composition/access/browserEntryContract.mjs';

// Only shell templates can introduce JSX. In particular, a contract's render
// string is a lookup key, never a snippet to insert into the browser bundle.
const templates = new Map();
function approve(render, component, gate, shell = false) {
  templates.set('SetupCheck>' + render, {component, gate, shell});
}
approve('ConnectApp', 'ConnectApp');
approve('PhoneServiceAuth', null, 'phone');
approve('FeedApp', 'FeedApp');
approve('ChessFriends', 'ChessFriends');
approve('Navigate', 'Navigate');
approve('AuthGate:instruct:scopedOnly=true:legacy=default:InstructApp', 'InstructApp', 'instruct', true);
approve('AuthGate:auto:scopedOnly=false:legacy=React.Fragment:AutoApp', 'AutoApp', 'auto');
approve('AuthGate:finance:scopedOnly=false:legacy=React.Fragment:FinanceApp', 'FinanceApp', 'finance');
approve('AuthGate:admin:scopedOnly=false:legacy=default:AdminApp', 'AdminApp', 'admin');
approve('AuthGate:settings:scopedOnly=true:legacy=default:PersonalSessions', 'PersonalSessions', 'settings', true);
approve('StationEntry', 'StationEntry', null, true);
for (const name of ['FitnessApp', 'PianoApp']) approve(name, name);
for (const name of ['ScreenRoute', 'SchoolDeepLinkRedirect'])
  approve(name, name, null, true);

function reviewed(path, operations) {
  const rows = operations.filter(row => row.channel === 'spa' && row.operation === path);
  const row = rows[0];
  const template = templates.get(row?.browserEntry?.render);
  const entry = row?.browserEntry;
  if (rows.length === 1 && typeof entry?.render === 'string'
      && (!template || browserRenderPolicy(entry.render) === null)) {
    throw new Error('Unapproved SPA renderer ' + JSON.stringify(entry.render) + ' for ' + path
      + '. For a new renderer, request review of the shell template in tools/scripts/registration/routes.mjs'
      + ' and the matching access policy in __backend/src/5_composition/access/browserEntryContract.mjs.'
      + ' Align frontend/api.contract.yml with the reviewed wrapper and access requirements.');
  }
  if (rows.length !== 1 || !template || row.variant !== ''
      || browserRenderPolicy(entry.render) !== row.surfaceId || !validBrowserEntryMetadata(row)
      || Object.keys(entry).some(key => !['render','proof','scope','resourceType','retainRegistration'].includes(key))
      || (row.permissionRef && row.permissionRef.action !== row.action))
    throw new Error('Missing, ambiguous or unsupported SPA operation for ' + path);
  return template;
}

function attribute(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_./:*-]+$/.test(value)) throw new Error('Invalid route literal ' + value);
  return JSON.stringify(value);
}

function lazy(entry, path) {
  if (!entry || !/^(?:__app_modules|frontend\/src)\/[\w./-]+$/.test(entry.file) || entry.file.split('/').includes('..'))
    throw new Error('Missing or invalid route entry for ' + path);
  const file = posix.relative('frontend/src/composition/generated', entry.file);
  const select = entry.exported === 'default' ? '' : '.then(m => ({ default: m[' + JSON.stringify(entry.exported) + '] }))';
  return 'React.lazy(() => import(' + JSON.stringify(file) + ')' + select + ')';
}

export function renderRoutes(experiences, operations) {
  const components = new Map();
  const fragments = {web: [], station: []};
  const adapters = {web: new Set(), station: new Set()};
  const imports = [
    "import React from 'react';",
    "import { Route, Navigate } from 'react-router-dom';",
    "import { RouteActivity } from '../../../../__capabilities/screen-host/browser/publishers.mjs';",
    "import AuthGate from '../../modules/Auth/AuthGate.jsx';",
    "import PhoneServiceAuth from '../../modules/Auth/PhoneServiceAuth.jsx';",
  ];
  for (const {routes = [], entry, id, kind} of experiences) {
    for (const {path, activityId, redirectTo} of routes) {
      const {component, gate, shell} = reviewed(path, operations);
      if (!Object.hasOwn(fragments, kind)) throw new Error('Missing route kind for ' + path);
      const name = component ?? id[0].toUpperCase() + id.slice(1).replaceAll('-', '_') + 'App';
      if (!/^[A-Z]\w*$/.test(name)) throw new Error('Invalid component for ' + path);
      let element;
      if (name === 'Navigate') {
        if (!redirectTo || activityId !== undefined) throw new Error('Invalid redirect for ' + path);
        element = '<Navigate to=' + attribute(redirectTo) + ' replace />';
      } else {
        if (redirectTo !== undefined) throw new Error('Unexpected redirect for ' + path);
        if (shell) adapters[kind].add(name);
        else {
          const loader = lazy(entry, path);
          if (components.has(name) && components.get(name) !== loader) throw new Error('Conflicting entry for ' + path);
          components.set(name, loader);
        }
        element = '<' + name + ' />';
        if (activityId !== undefined)
          element = '<RouteActivity appId=' + attribute(activityId) + '>' + element + '</RouteActivity>';
        if (gate === 'phone') element = '<PhoneServiceAuth>' + element + '</PhoneServiceAuth>';
        else if (gate) {
          const extra = gate === 'settings' || gate === 'instruct' ? ' scopedOnly' :
            gate === 'admin' ? '' : ' LegacyBoundary={React.Fragment}';
          element = '<AuthGate app=' + attribute(gate) + extra + '>' + element + '</AuthGate>';
        }
      }
      fragments[kind].push('    <Route path=' + attribute(path) + ' element={' + element + '} />');
    }
  }
  function factory(kind, name) {
    const args = [...adapters[kind]].join(', ');
    return ['export function ' + name + '({' + args + '}) {', '  return <>', ...fragments[kind], '  </>;', '}'];
  }
  return ['// Generated by npm run registration:generate. Do not edit.', ...imports, '',
    ...Array.from(components, ([name, loader]) => 'const ' + name + ' = ' + loader + ';'), '',
    ...factory('web', 'registeredRoutes'), '', ...factory('station', 'registeredStationRoutes'), ''].join('\n');
}
