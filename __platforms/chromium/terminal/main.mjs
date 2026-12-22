import { app, BrowserWindow, Menu, session } from 'electron'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { policy, lock, watchdog } from './policy.mjs'

export async function launch(control, settings) {
  const config = policy(settings, {
    origin: process.env.STATION_ORIGIN,
    screen: process.env.STATION_SCREEN,
    device: process.env.STATION_DEVICE_ID,
    screens: process.env.STATION_FITNESS_SCREENS,
  })
  const key = readFileSync(process.env.TERMINAL_KEY_FILE,'utf8').trim()
  app.enableSandbox()
  await app.whenReady()
  Menu.setApplicationMenu(null)
  const isolated = session.fromPartition('terminal',{cache:false})
  isolated.setPermissionRequestHandler((_wc,_permission,done)=>done(false))
  isolated.setPermissionCheckHandler(()=>false)
  isolated.on('will-download',event=>event.preventDefault())
  isolated.webRequest.onBeforeRequest((details,done)=>{
    done({cancel:details.resourceType === 'mainFrame' && !config.allowed(details.url)})
  })

  let current, healthy = false, pending = false
  const watch = watchdog(config.timeout,open)
  function open() {
    const previous = current
    healthy = pending = false
    current = new BrowserWindow({
      kiosk:true, fullscreen:true, autoHideMenuBar:true,
      webPreferences:{session:isolated, sandbox:true,contextIsolation:true,nodeIntegration:false,
        webSecurity:true,webviewTag:false,devTools:false,navigateOnDragDrop:false}
    })
    previous?.destroy()
    const wc = current.webContents
    const active = () => !wc.isDestroyed() && current.webContents === wc
    lock(wc,config)
    wc.on('render-process-gone',()=>{ if (active()) watch.failed() })
    wc.on('did-navigate-in-page',(_event,url,main)=>{
      if (main && active() && !config.allowed(url)) watch.failed()
    })
    wc.loadURL(config.start,{extraHeaders:'Cache-Control: no-cache\n'}).catch(()=>{})
  }
  const server = control(key,{
    status:()=>({healthy}),
    reload:()=>watch.failed(),
    screenshot:async()=> (await current.webContents.capturePage()).toPNG()
  })
  server.on('error',()=>app.exit(1))
  open()
  // A pending renderer probe must never block the main process deadline.
  setInterval(()=>{
    watch.tick()
    if (pending) return
    const wc = current.webContents
    if (wc.isLoadingMainFrame()) { healthy = false; return }
    if (!config.allowed(wc.getURL())) return watch.failed()
    pending = true
    healthy = false
    wc.executeJavaScriptInIsolatedWorld(1001,[{
      code:'!!document.querySelector(' + JSON.stringify(config.selector) + ')'
    }]).catch(()=>false).then(ok=>{
      if (wc !== current.webContents) return
      pending = false
      healthy = ok
      if (ok) watch.health(true)
    })
  },1500)
  // Check the deployed HTML outside service workers. Rotate the renderer
  // on an asset revision so stale chunks cannot survive a Station release.
  let revision
  async function checkRelease() {
    try {
      const response = await fetch(config.start,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)})
      if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) return
      const hash = createHash('sha256').update(await response.text()).digest('hex')
      if (revision && hash !== revision) {
        await isolated.clearStorageData({storages:['serviceworkers','cachestorage']})
        watch.failed()
      }
      revision = hash
    } catch { /* The renderer watchdog handles outages. */ }
  }
  checkRelease()
  setInterval(checkRelease,60000)
}
