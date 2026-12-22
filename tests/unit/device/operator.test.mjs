import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { operatorDependencies } from '../../../tools/cli/androidOperator.mjs'
import { main } from '../../../__platforms/android/cli/dayside-device.mjs'

import { expect, it, vi } from 'vitest'
import { main as acceptance } from '../../../__platforms/android/cli/acceptance.mjs'

it('separate operator and integration dependencies', () => {
  for (const file of ['providerFleet', 'dayside-device', 'acceptance', 'trust']) {
    expect(readFileSync(`__platforms/android/cli/${file}.mjs`, 'utf8')).not.toMatch(/#(?:composition|adapters)\//)
  }
})

it('never opens credentials or fetches without explicit live configuration', async () => {
  const { runLiveProbe } = await import('../../live/device/libby.mjs')
  const runtimeFactory = vi.fn(), fetch = vi.fn()
  for (const env of [{}, { LIBBY_LIVE: '1' }]) {
    expect(await runLiveProbe({ env, runtimeFactory, fetch })).toMatchObject({ success: false })
  }
  expect(runtimeFactory).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

const env = { DAYSIDE_DATA_PATH: '/fixture' }
const fixture = t => {
  const dir = mkdtempSync(join(tmpdir(), 'operator-'))
  t.onTestFinished(() => rmSync(dir, { recursive: true }))
  writeFileSync(join(dir, 'portal.yml'), 'id: portal\ncontrol: { port: 8780, lifelinePort: 8781 }')
  return dir
}

it('reads the selected device once and redacts both authorities', async t => {
  const portal = { host: 'example.invalid', controlToken: 'CONTROL_CANARY', recoveryToken: 'RECOVERY_CANARY' }
  const open = vi.fn(async () => ({ getHouseholdAuth: () => ({ portal }) }))
  const out = { log: vi.fn(), error: vi.fn() }
  const deps = operatorDependencies({ env, open, out })
  const fetchImpl = vi.fn(async () => new Response('CONTROL_CANARY RECOVERY_CANARY'))
  expect(await main(['portal', 'status'], { ...deps, devicesDir: fixture(t), fetchImpl })).toBe(0)
  expect(open).toHaveBeenCalledTimes(1)
  expect(fetchImpl.mock.calls[0][1].headers['X-Dayside-Token']).toBe(portal.controlToken)
  expect(out.log).toHaveBeenCalledWith('[token] [token]')
})

it('does not expose provider diagnostics or incomplete credentials', async () => {
  for (const open of [
    async () => { throw Object.assign(Error('CANARY'), { code: 'CANARY' }) },
    async () => ({ getHouseholdAuth: () => ({ portal: { controlToken: 'CANARY' } }) }),
  ]) {
    await expect(operatorDependencies({ env, open }).credentialsFor('portal')).rejects.toThrow(/^(secrets provider unavailable \(error\)|missing or invalid device credentials)$/)
  }
})

it('both CLI commands suppress private YAML in errors', t => {
  const dir = fixture(t)
  const file = join(dir, 'tokens.yml')
  writeFileSync(file, 'portal: { token: CANARY, bad: [unclosed')
  for (const command of ['device', 'acceptance']) {
    const { stdout, stderr, status } = spawnSync(process.execPath,
      [`tools/cli/dayside-${command}.cli.mjs`, 'portal', ...(command === 'device' ? ['status'] : [])],
      { encoding: 'utf8', env: { DAYSIDE_ANDROID_TOKENS: file, DAYSIDE_ANDROID_DEVICES: dir } })
    expect(status).toBe(1)
    expect(stderr).toMatch(/tokens file is not valid YAML \(line \d+\)/)
    expect(stdout + stderr).not.toContain('CANARY')
  }
})

it('acceptance uses injected credentials and sanitizes transport failures', async t => {
  const portal = { host: 'example.invalid', token: 'CANARY' }
  const open = async () => ({ getHouseholdAuth: () => ({ portal }) })
  const out = { log: vi.fn(), error: vi.fn() }
  const fetchImpl = vi.fn(async () => { throw Error('CANARY') })
  const deps = operatorDependencies({ env, open, out })
  expect(await acceptance(['portal', '--only', 'core.status'], {
    ...deps, devicesDir: fixture(t), fetchImpl,
  })).toBe(1)
  expect(fetchImpl.mock.calls[0][1].headers['X-Dayside-Token']).toBe('CANARY')
  expect(JSON.stringify(out.log.mock.calls)).not.toContain('CANARY')
})
