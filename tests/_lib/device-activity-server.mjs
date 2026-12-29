import { loadDeviceActivityRollout } from '../../__backend/src/5_composition/modules/deviceActivityRollout.mjs';
import { createServer as httpsServer } from 'node:https';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { ServiceCredentialRegistry } from '../../__backend/src/3_applications/auth/ServiceCredentialRegistry.mjs';
import { NodeServiceCredentialSecrets } from '../../__backend/src/1_adapters/auth/YamlServiceCredentialStore.mjs';
import { AccessService } from '../../__backend/src/3_applications/auth/AccessService.mjs';
import { createFoundationActionCatalog } from '../../__backend/src/3_applications/auth/ActionCatalog.mjs';
import { roomAccess } from '../../__backend/src/4_api/middleware/screenIdentityResolver.mjs';
import express from 'express';
import { createServer } from 'vite';
import { resolve } from 'node:path';
import { realpathSync } from 'node:fs';
import { captureExpressAssembly } from '../../__backend/src/5_composition/access/httpSurfaceCapture.mjs';
import { permissionGate } from '../../__backend/src/4_api/middleware/permissionGate.mjs';
import { workloadScope } from '../../__capabilities/iam/server/application/WorkloadScope.mjs';
import { workloadResolver, deviceResolver } from '../../__backend/src/4_api/middleware/deviceResolver.mjs';
import { createDeviceRouter } from '../../__backend/src/4_api/v1/routers/device.mjs';
import { DeviceActivityService } from '../../__backend/src/3_applications/devices/services/DeviceActivityService.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

const html = `<!doctype html><div id="root"></div>
<script type="module">
  import React from 'react';
  import { createRoot } from 'react-dom/client';
  import { BrowserRouter } from 'react-router-dom';
  import AppContainer from '/frontend/src/modules/AppContainer/AppContainer.jsx';
  const open = {app: location.pathname.split('/')[2]};
  createRoot(document.getElementById('root')).render(
    React.createElement(BrowserRouter, null, React.createElement(AppContainer, {standalone:true,open}))
  );
</script>`;

// A paired test station exercises the same cookie, workload and resource
// decisions as the installation. Neither the header nor a LAN origin grants access.
export async function stationFixture(stationOrigin, {rollout, viewerGrants} = {}) {
  const primary = 'test';
  const records = new Map();
  const registry = new ServiceCredentialRegistry({
    repository:{
      read:(_,id)=>records.get(id) ?? null,
      write:(record,_,{beforeCommit})=>beforeCommit(()=>records.set(record.credentialId,record)),
    },
    secrets:new NodeServiceCredentialSecrets(),now:Date.now,runManagementAuthorized:(_,effect)=>effect(),
  });
  const grants = [];
  const pair = async (id,resources) => {
    const ctx = {householdId:primary};
    const enrollment = {ctx,householdId:primary,credentialId:id};
    const assigned = resources.map(([action,type,target],i)=>({id:id+i,action,scope:'resource',effect:'allow',
      grantee:{kind:'device',id},resource:{type,id:target}}));
    grants.push(...assigned);
    const {credential:claim} = await registry.issue({...enrollment,id,kind:'device',usages:['station'],grants:assigned});
    const keys = generateKeyPairSync('ec',{namedCurve:'prime256v1'});
    const paired = await registry.redeemStation({householdId:primary,claim,publicKey:keys.publicKey.export({type:'spki',format:'der'}).toString('base64')});
    const {challenge} = await registry.stationChallenge(enrollment);
    const {credential} = await registry.stationSession({householdId:primary,challenge,
      signature:sign('sha256',Buffer.from(challenge),keys.privateKey).toString('base64')});
    return {credential,revoke:()=>registry.revoke({...enrollment,expectedVersion:paired.version})};
  };
  const kiosk = await pair('tv',[['device.write','device','tv']]);
  const viewer = await pair('viewer',viewerGrants ?? [['device.read','fleet',primary],['device.read','device','tv']]);
  const catalog = createFoundationActionCatalog();
  const readPolicy = () => ({ householdId: primary, revision: 1, grants });
  const policies = { read: readPolicy, readForDecision: readPolicy };
  const runtime = { catalog, policies, routes: { enabledFor: () => true },
    accessService: new AccessService({ catalog, memberships: {}, clock: Date.now, policies }) };
  const activityRollout = loadDeviceActivityRollout({
    configService:{getDefaultHouseholdId:()=>primary},
    dataService:{household:{readStrictEntry:()=>({found:rollout!==undefined,value:rollout})}},
  });
  const activityService = new DeviceActivityService({acceptsPublisher:id=>activityRollout.canPublish(primary,id)});
  const {result:app} = await captureExpressAssembly({
    Router:express.Router,catalog,policyRuntime:()=>({runtime,primary,enforce:true}),
    assemble(){
      const app = express().use(express.json(),deviceResolver());
      const appRoutes = {admin:['device/*']};
      app.use('/api/v1',(req,res,next)=>{
        req.householdId = primary;
        req.activityRollout = activityRollout;
        req.canonicalActivityDevice = id=>activityService.canonicalId(id);
        next();
      },
        workloadResolver(registry,workloadScope),
        roomAccess({ sharedScreen: sharedScreenPolicy,registry,scopedAuth:runtime,installationHousehold:primary,appRoutes}),
        permissionGate({appRoutes,requireAdmission:true,inheritedAdmission:(...args)=>runtime.inheritedAdmission(...args)}));
      app.use('/api/v1/device',createDeviceRouter({activityService}));
      return app;
    },
  });
  return {app,kiosk,viewer,activityService,grants};
}

const viewerHtml = `<!doctype html><div id="root"></div>
<script type="module">
  import React from 'react';
  import { createRoot } from 'react-dom/client';
  import { useFleetActivities, useActivityDirectory } from '/__app_modules/media/media-library/browser/fleet/FleetProvider.jsx';
  import { ActivityView } from '/__app_modules/media/media-library/browser/fleet/ActivityView.jsx';
  function Viewer() {
    const snapshot = useFleetActivities(useActivityDirectory(true),true).get('tv');
    return snapshot ? React.createElement(ActivityView,{snapshot}) : null;
  }
  createRoot(document.getElementById('root')).render(React.createElement(Viewer));
</script>`;

export async function startActivityServer(cacheDir, {rollout = {version:1,publishers:['tv'],readers:['viewer']}} = {}) {
  // Keep the throwaway key and certificate in one in-memory PEM. On Linux
  // OpenSSL cannot reopen a Node child process's socket as /dev/stdin.
  const pem = execFileSync('openssl', ['req', '-new', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', '-', '-subj', '/CN=127.0.0.1', '-days', '1'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const app = express();
  const deps = ['react','react-dom','react-router-dom'];
  const server = await createServer({
    configFile:false, envDir:false, cacheDir, appType:'custom',
    optimizeDeps:{entries:[],include:['react','react-dom/client','react-router-dom']},
    resolve:{alias:{
      '@shared-contracts':resolve('shared/contracts'),
      '@':resolve('frontend/src'),
      ...Object.fromEntries(deps.map(name=>[name,resolve('frontend/node_modules',name)])),
    }},
    oxc:{jsx:{runtime:'automatic'}},
    server:{middlewareMode:true,hmr:false,ws:false,fs:{allow:[process.cwd(),realpathSync('frontend/node_modules')]}},
    plugins:[{name:'activity-test',configureServer(vite){
      app.get('/viewer',async(req,res)=>res.type('html').send(await vite.transformIndexHtml(req.url,viewerHtml)));
      app.get('/app/:appId',async(req,res,next)=>{
        try { res.type('html').send(await vite.transformIndexHtml(req.url,html)); }
        catch(error) { next(error); }
      });
      vite.middlewares.use(app);
    }}],
  });
  const httpServer = httpsServer({ key: pem, cert: pem }, server.middlewares);
  await new Promise(resolve=>httpServer.listen(0,'127.0.0.1',resolve));
  const origin = 'https://127.0.0.1:'+httpServer.address().port;
  const fixture = await stationFixture(origin,{rollout});
  app.use(fixture.app);
  return {origin,fixture,httpServer,async close(){
    httpServer.closeAllConnections();
    await new Promise(resolve=>httpServer.close(resolve));
    await server.close();
  }};
}
