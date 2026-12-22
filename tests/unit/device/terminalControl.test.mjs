import { expect, it, vi } from 'vitest'
import { once } from 'node:events'
import { control } from '../../../__capabilities/screen-host/chromium/terminal/index.js'

it('authenticates loopback controls, bounds capture concurrency and rejects arbitrary commands', async ctx => {
  const key = 'k'.repeat(40)
  const reload = vi.fn()
  let finish
  const server = control(key,{status:()=>({healthy:true}),reload,
    screenshot:()=>new Promise(r=>finish=r)},0)
  ctx.onTestFinished(()=>{server.close();server.closeAllConnections()})
  await once(server,'listening')
  expect(server.address().address).toBe('127.0.0.1')
  const call = (path,token=key,method='GET')=>fetch('http://127.0.0.1:'+server.address().port+path,
    {method,headers:token?{Authorization:'Bearer '+token}:{}})
  for(const k of ['',key+'x']) expect((await call('/status',k)).status).toBe(401)
  expect(await (await call('/status')).json()).toEqual({healthy:true})
  expect((await call('/shell')).status).toBe(404)
  expect((await call('/kiosk/reload',key,'POST')).ok).toBe(true)
  expect(reload).toHaveBeenCalledOnce()
  const pending = call('/debug/screenshot')
  await vi.waitFor(()=>expect(finish).toBeDefined())
  expect((await call('/debug/screenshot')).status).toBe(429)
  finish(Buffer.from('png'))
  expect(await (await pending).text()).toBe('png')
})
