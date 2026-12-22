import { expect, it, vi } from 'vitest'
import { chromium } from '../../../tools/device/adapters/chromium.mjs'
import { discover } from '../../../tools/device/discover.mjs'
import { resolve } from '../../../tools/device/resolve.mjs'
import { policy, watchdog, lock } from '../../../__platforms/chromium/terminal/policy.mjs'

const origin = 'https://station.test'
function selection(...names) {
  return resolve({ id:'test', platform:'chromium', variant:'terminal', buildable:true,
    profiles:names.map(n => 'screen-host/'+n), include:[], exclude:[], settings:{} },
    discover('.', 'chromium'), new Map(), [])
}
it('requires one terminal profile and isolates it from MV3', () => {
  for (const name of ['office','garage']) {
    const m = selection(name)
    expect(chromium.validate(m)).toEqual([])
    expect(chromium.validate({...m, target:{...m.target, variant:'extension'}})).not.toEqual([])
  }
})
it('locks origin, supported routes, popups and context menus', () => {
  const p = policy({ app:'fitness', timeout:12000 }, { origin, device:'fixture' })
  expect(p.allowed(origin+'/fitness/play/12')).toBe(true)
  for (const url of ['https://station.test.evil/fitness',origin+'/admin','file:///fitness',
    origin+'/fitness/other',origin+'/fitness?redirect=x','https://a@station.test/fitness'])
    expect(p.allowed(url)).toBe(false)
  const events = {}
  const preventDefault = vi.fn()
  lock({on:(k,v)=>events[k]=v,setWindowOpenHandler:f=>events.popup=f},p)
  expect(events.popup()).toEqual({action:'deny'})
  for(const key of ['will-navigate','will-redirect','context-menu'])
    events[key]({ preventDefault, url:origin+'/admin', isMainFrame:true })
  expect(preventDefault).toHaveBeenCalledTimes(3)
  const office = policy({app:'screen',timeout:18000},{ origin, screen:'example' })
  expect(office.start).toBe(origin+'/screen/example')
  expect(office.allowed(origin+'/screen/other')).toBe(false)
})
it('resets timeout on healthy probes and recovers crashes and off-app immediately', () => {
  const recover = vi.fn()
  const watch = watchdog(12000,recover,0)
  watch.tick(11000)
  watch.health(true,11000)
  watch.tick(22000)
  expect(recover).not.toHaveBeenCalled()
  watch.tick(23000)
  watch.failed(24000)
  watch.health(false,25000)
  expect(recover).toHaveBeenCalledTimes(3)
})

it('allows only bound fitness identity, configured screens and supported menu forms', () => {
  const settings = { app:'fitness', timeout:12000 }
  const p = policy(settings,{ origin, device:'fixture-1', screens:'training,history' })
  expect(p.start).toBe(origin+'/fitness?device=fixture-1')
  expect(p.allowed(p.start)).toBe(true)
  for (const path of ['home','training','history/session-123','menu/123,456','menu/workouts','users','ambience/party-1'])
    expect(p.allowed(origin+'/fitness/'+path)).toBe(true)
  for (const path of ['?device=other','?device=fixture-1&x=y','?device=fixture-1#x',
    '/home?device=fixture-1','/admin','/menu/1,,2','/training/settings','/menu/a/b','/users/1','/ambience','/ambience/x/y','/ambience/x?q=1'])
    expect(p.allowed(origin+'/fitness'+path)).toBe(false)
  for (const device of [undefined,'','foo&redirect=x'])
    expect(()=>policy(settings,{origin,device})).toThrow()
})
