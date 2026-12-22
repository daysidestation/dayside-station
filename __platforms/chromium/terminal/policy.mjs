export function policy({ app, timeout }, { origin, screen, device, screens }) {
  const base = new URL(origin)
  if (origin !== base.origin || base.protocol !== 'https:' ||
      !Number.isInteger(timeout) || timeout < 8000 || timeout > 24000 ||
      !['fitness','screen'].includes(app)) throw new Error('Invalid terminal settings')
  const fitness = app === 'fitness'
  if (!fitness && !/^[\w-]{1,64}$/.test(screen ?? '')) throw new Error('Invalid screen')
  if (fitness && !/^[a-zA-Z0-9][\w.-]*$/.test(device ?? '')) throw new Error('Invalid Station device ID')
  const configured = new Set(['home', ...(fitness && screens ? screens.split(',') : [])])
  for (const id of configured) {
    if (!/^[\w-]+$/.test(id)) throw new Error('Invalid fitness screen')
  }
  const path = fitness ? '/fitness' : '/screen/' + screen
  const start = origin + path + (fitness ? '?device=' + device : '')
  return {
    start, timeout,
    selector: fitness ? '[data-fitness-ready="true"]' : '.screen-root--' + screen,
    allowed(value) {
      try {
        if (value === start) return true
        const url = new URL(value)
        if (value !== origin + url.pathname) return false
        if (url.pathname === path) return true
        if (!fitness) return false
        const route = /^\/fitness\/([\w-]+)(?:\/session-[\w-]+)?$/.exec(url.pathname)
        return url.pathname === '/fitness/users' || Boolean(route && configured.has(route[1])) ||
          /^\/fitness\/menu\/[\w-]+(?:,[\w-]+)*$/.test(url.pathname) ||
          /^\/fitness\/(play|show|module|ambience)\/[\w-]+$/.test(url.pathname)
      } catch { return false }
    }
  }
}

export function lock(contents, policy) {
  contents.setWindowOpenHandler(()=>({action:'deny'}))
  const guard = event => {
    if (event.isMainFrame !== false && !policy.allowed(event.url)) event.preventDefault()
  }
  contents.on('will-navigate',guard)
  contents.on('will-redirect',guard)
  contents.on('context-menu',event=>event.preventDefault())
  contents.on('before-input-event',(event,input)=>{
    if (input.key === 'F12' || input.key === 'F11' ||
        (input.control && /^[tnwluirpjsof]$/i.test(input.key))) event.preventDefault()
  })
}

export function watchdog(timeout,recover,now = Date.now()) {
  let deadline = now + timeout
  function failed(time = Date.now()) {
    deadline = time + timeout
    recover()
  }
  return {
    failed,
    tick(time = Date.now()) { if (time >= deadline) failed(time) },
    health(allowed,time = Date.now()) {
      if (!allowed) failed(time)
      else deadline = time + timeout
    }
  }
}
